import EventEmitter from 'node:events'
import { lookup } from 'node:dns/promises'
import { buildLayout, KEY_COUNT, type BuiltLayout, type KeyState } from './layout.js'
import { SharedSocket } from './socket.js'

const CMD_LAYOUT_BLOCK = 0x42 // 'B'
const CMD_POLL = 0x4f // 'O'
const MSG_QUARTZ = 0x51 // 'Q'
const REPLY_OK = 0x79 // 'y'
const REPLY_NO_LAYOUT = 0x6e // 'n'

/**
 * Where the panel puts a layout. 2 is working memory only, lost when the link or power goes.
 * 1 would write it to flash: never use it, the panel's own configuration has to be left alone.
 */
const STORE_MEMORY_ONLY = 2

const BLOCK_SIZE = 480
/** Give up after this many tries in a row without hearing anything at all */
const QUIET_TRIES = 12
/** Give up after this many tries even if the panel is still sending other messages */
const MAX_TRIES = 60
/** How long the panel may take to announce the selected keys of a new layout */
const ANNOUNCE_TIME = 5000

export interface PanelOptions {
	address: string
	idleColour: number
	localPort: number
	panelPort: number
	replyTimeout: number
	pollInterval: number
	/** The panel drops a silent session after 10 seconds, so wait longer than that before a new one */
	reconnectDelay: number
}

export const defaultPanelOptions = {
	localPort: 2001,
	panelPort: 2001,
	replyTimeout: 500,
	pollInterval: 1000,
	reconnectDelay: 11000,
}

interface PanelEvents {
	online: []
	offline: [reason: Error]
	/** Key index from 0. The panel does not report releases */
	press: [key: number]
	log: [level: 'info' | 'warn' | 'debug', message: string]
}

export class PanelLink extends EventEmitter<PanelEvents> {
	readonly #options: PanelOptions
	readonly #stop = new AbortController()
	#running: Promise<void> | undefined

	#socket: SharedSocket | undefined
	#ip = ''
	#sequence = 0
	#lastReceived = 0
	#recent: number[] = []
	#onReply: ((reply: number) => void) | undefined
	#online = false
	#heard = false

	#keys: KeyState[] = emptyKeys()
	#layout: BuiltLayout | undefined
	#announcements: { message: string; expires: number }[] = []
	#dirtyAt: number | undefined
	#force = false

	constructor(options: PanelOptions) {
		super()
		this.#options = options
	}

	get online(): boolean {
		return this.#online
	}

	start(): void {
		this.#running ??= this.#run()
	}

	async stop(): Promise<void> {
		this.#stop.abort()
		await this.#running
		// Companion keeps a surface open until told otherwise, and would refuse it when it comes back
		this.emit('offline', new Error('The connection was stopped'))
	}

	setKey(index: number, key: KeyState): void {
		const current = this.#keys[index]
		if (!current || (current.text === key.text && current.rgb === key.rgb)) return
		this.#keys[index] = key
		this.#schedule(60)
	}

	setAllKeys(keys: KeyState[]): void {
		this.#keys = keys
		this.#schedule(60)
	}

	#schedule(delay: number): void {
		// Keep the earliest time, so a steady stream of updates can't hold back the panel
		this.#dirtyAt = Math.min(this.#dirtyAt ?? Infinity, Date.now() + delay)
	}

	async #sleep(ms: number): Promise<void> {
		const signal = this.#stop.signal
		if (signal.aborted) return
		await new Promise<void>((resolve) => {
			const done = () => {
				clearTimeout(timer)
				signal.removeEventListener('abort', done)
				resolve()
			}
			const timer = setTimeout(done, ms)
			signal.addEventListener('abort', done)
		})
	}

	async #run(): Promise<void> {
		let lastProblem = ''
		while (!this.#stop.signal.aborted) {
			let wasOnline = false
			try {
				await this.#connect()
				wasOnline = true
				lastProblem = ''
				this.#online = true
				this.emit('log', 'info', `Connected to ${this.#options.address}`)
				this.emit('online')
				await this.#serve()
			} catch (e) {
				const error = e instanceof Error ? e : new Error(String(e))
				// Only report a problem once, not on every retry
				if (!this.#stop.signal.aborted && error.message !== lastProblem) {
					this.emit('log', 'warn', `${this.#options.address}: ${error.message}. Will keep trying`)
				}
				lastProblem = error.message
				if (this.#online) {
					this.#online = false
					if (!this.#stop.signal.aborted) this.emit('offline', error)
				}
			} finally {
				this.#online = false
				this.#socket?.release(this.#ip)
				this.#socket = undefined
			}
			await this.#sleep(wasOnline ? this.#options.reconnectDelay : Math.min(3000, this.#options.reconnectDelay))
		}
	}

	async #connect(): Promise<void> {
		this.#ip = (await lookup(this.#options.address, 4)).address
		this.#sequence = 0 // Tells the panel to start a new session
		this.#lastReceived = 0
		this.#recent = []
		this.#announcements = []
		try {
			this.#socket = await SharedSocket.acquire(this.#options.localPort, this.#ip, (m) => this.#receive(m))
		} catch (e) {
			if ((e as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw e
			throw new Error(`UDP port ${this.#options.localPort} is being used by another program`)
		}
		await this.#poll()
		this.#layout = undefined
		this.#schedule(0)
	}

	async #serve(): Promise<void> {
		let polledAt = Date.now()
		while (!this.#stop.signal.aborted) {
			if (this.#dirtyAt !== undefined && Date.now() >= this.#dirtyAt) {
				this.#dirtyAt = undefined
				await this.#showKeys()
			}
			if (Date.now() - polledAt >= this.#options.pollInterval) {
				polledAt = Date.now()
				if ((await this.#poll()) === REPLY_NO_LAYOUT && this.#layout) {
					this.emit('log', 'debug', 'The panel lost its layout, sending it again')
					this.#layout = undefined
					this.#schedule(0)
				}
			}
			await this.#sleep(20)
		}
	}

	async #showKeys(): Promise<void> {
		const layout = buildLayout(this.#keys, this.#options.idleColour)
		if (!this.#force && this.#layout?.data.equals(layout.data)) return
		this.#force = false
		this.#layout = layout
		// Added to any still to arrive from the last layout, which can be late when packets are lost
		const expected = layout.announcements.map((message) => ({ message, expires: Infinity }))
		this.#announcements.push(...expected)

		const count = Math.ceil(layout.data.length / BLOCK_SIZE)
		for (let i = 0; i < count; i++) {
			const bytes = layout.data.subarray(i * BLOCK_SIZE, (i + 1) * BLOCK_SIZE)
			const flags = (i & 0x3f) | (i === 0 ? 0x80 : 0) | (i === count - 1 ? 0x40 : 0)
			const reply = await this.#request(
				CMD_LAYOUT_BLOCK,
				Buffer.concat([Buffer.from([1, 0, STORE_MEMORY_ONLY, 0, 0, flags]), bytes]),
			)
			if (reply !== REPLY_OK) throw new Error(`The panel refused the layout (block ${i + 1} of ${count})`)
		}
		for (const a of expected) a.expires = Date.now() + ANNOUNCE_TIME
	}

	async #poll(): Promise<number> {
		return this.#request(CMD_POLL, Buffer.alloc(0))
	}

	async #request(command: number, data: Buffer): Promise<number> {
		const frame = Buffer.alloc(8 + data.length)
		frame[0] = 1
		frame[1] = this.#sequence
		frame[5] = command
		frame.writeUInt16BE(data.length, 6)
		data.copy(frame, 8)
		this.#sequence = this.#sequence >= 255 ? 1 : this.#sequence + 1

		// The panel resends lost messages oldest first, so a reply can be held up behind others.
		// While it is still talking, the link is fine
		let quiet = 0
		for (let attempt = 0; attempt < MAX_TRIES && quiet < QUIET_TRIES; attempt++) {
			if (this.#stop.signal.aborted) throw new Error('Stopped')
			frame[2] = this.#lastReceived
			this.#heard = false
			const reply = new Promise<number | undefined>((resolve) => {
				const timer = setTimeout(() => resolve(undefined), this.#options.replyTimeout)
				this.#onReply = (value) => {
					clearTimeout(timer)
					resolve(value)
				}
			})
			this.#socket?.send(frame, this.#options.panelPort, this.#ip)
			const value = await reply
			this.#onReply = undefined
			if (value !== undefined) return value
			quiet = this.#heard ? 0 : quiet + 1
		}
		throw new Error('No answer from the panel')
	}

	#receive(frame: Buffer): void {
		this.#heard = true
		if (frame.length <= 5) return // Only an acknowledgement
		const sequence = frame[1]
		this.#lastReceived = sequence
		this.#socket?.send(Buffer.from([1, 0, sequence, 0, 0]), this.#options.panelPort, this.#ip)

		// The panel repeats messages until they are acknowledged
		if (this.#recent.includes(sequence)) return
		this.#recent.push(sequence)
		if (this.#recent.length > 32) this.#recent.shift()

		let pos = 5 + frame[3]
		while (pos + 3 <= frame.length) {
			const end = pos + 3 + frame.readUInt16BE(pos + 1)
			if (frame[pos] === MSG_QUARTZ) this.#quartz(frame.toString('latin1', pos + 3, end))
			else this.#onReply?.(frame[pos])
			pos = end
		}
	}

	#quartz(text: string): void {
		for (const part of text.split('\r')) {
			const message = part.trim().replace(/^\./, '')
			const match = /^(?:F|I[A-Z]+)(\d{3})$/.exec(message)
			if (!match) continue

			// Loading a layout makes the panel announce its selected keys, which are not presses
			this.#announcements = this.#announcements.filter((a) => a.expires > Date.now())
			const announced = this.#announcements.findIndex((a) => a.message === message)
			if (announced >= 0) {
				this.#announcements.splice(announced, 1)
				continue
			}

			const key = Number(match[1]) - 1
			if (key < 0 || key >= KEY_COUNT) continue
			if (message.startsWith('I') && this.#layout?.changesOnPress[key]) {
				this.#force = true
				this.#schedule(350)
			}
			this.emit('press', key)
		}
	}
}

export function emptyKeys(): KeyState[] {
	return Array.from({ length: KEY_COUNT }, () => ({ text: '', rgb: 0 }))
}
