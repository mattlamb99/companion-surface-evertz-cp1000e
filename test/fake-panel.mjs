// A simulated CP-1000E: sessions, acknowledgements, resends, layouts and presses.
import dgram from 'node:dgram'

const AREAS = { keymap: 0x80, types: 0x800, args: 0x1000, labels: 0x258, index: 0x78, counts: 4, palette: 20, spare: 20 }
const LEVELS = 'VABCDEFG'

export class FakePanel {
	socket = dgram.createSocket('udp4')
	loss = 0
	mute = false
	loads = 0
	stores = new Set()
	hasLayout = false
	seed = 7
	offered = 0
	dropped = 0
	expected = 0
	#tx = 0
	#queue = []
	#blocks = []

	async start(port) {
		this.socket.on('message', (m, from) => this.#receive(m, from))
		this.socket.on('error', () => {})
		await new Promise((r) => this.socket.bind(port, '127.0.0.1', r))
		this.timer = setInterval(() => this.#queue[0] && Date.now() - this.#queue[0].at > 400 && this.#transmit(this.#queue[0]), 20)
	}
	stop() {
		clearInterval(this.timer)
		this.socket.close()
	}
	#lost() {
		if (this.mute) return true
		if (!this.loss) return false
		// mulberry32, so that a failing run can be repeated
		this.seed = (this.seed + 0x6d2b79f5) | 0
		let v = Math.imul(this.seed ^ (this.seed >>> 15), 1 | this.seed)
		v = (v + Math.imul(v ^ (v >>> 7), 61 | v)) ^ v
		const lost = ((v ^ (v >>> 14)) >>> 0) % 100 < this.loss
		this.offered++
		if (lost) this.dropped++
		return lost
	}
	#transmit(item) {
		item.at = Date.now()
		if (!this.#lost()) this.socket.send(item.frame, this.peer.port, this.peer.address)
	}
	#say(command, text = '') {
		const frame = Buffer.concat([Buffer.from([1, this.#tx, 0, 0, 0, command.charCodeAt(0), 0, text.length]), Buffer.from(text)])
		this.#tx = this.#tx === 255 ? 1 : this.#tx + 1
		const item = { frame, at: 0 }
		this.#queue.push(item)
		this.#transmit(item)
	}
	#receive(m, from) {
		if (this.#lost()) return
		this.peer = from
		if (m.length === 5) {
			this.#queue = this.#queue.filter((q) => q.frame[1] !== m[2])
			return
		}
		if (m[1] === 0) {
			if (this.expected === 1) return // A repeat
			this.#tx = 0
			this.#queue = []
		} else if (m[1] !== this.expected) return
		this.expected = m[1] === 255 ? 1 : m[1] + 1

		if (m[5] === 0x4f) this.#say(this.hasLayout ? 'y' : 'n')
		if (m[5] === 0x42) {
			this.stores.add(m[10])
			if (m[13] & 0x80) this.#blocks = []
			this.#blocks.push(m.subarray(14))
			this.#say('y')
			if (m[13] & 0x40) this.#load(Buffer.concat(this.#blocks))
		}
	}
	#load(file) {
		if (file.readUInt32BE(2) !== file.length) throw new Error('Wrong length in layout header')
		const records = {}
		for (let p = 12; p < file.length; ) {
			const n = file.readUInt16BE(p + 1)
			records[file[p]] = file.subarray(p + 3, p + 3 + n)
			p += 3 + n
		}
		let p = 0
		for (const [name, size] of Object.entries(AREAS)) {
			this[name] = records[0x64].subarray(p, p + size)
			p += size
		}
		if (p !== records[0x64].length) throw new Error('Wrong area sizes')
		this.masks = LEVELS.split('').map((_, i) => records[0x65].readUInt16BE(i * 2))
		this.selected = LEVELS.split('').map((_, i) => records[0x65].readUInt16BE(16 + i * 2))
		this.loads++
		this.hasLayout = true
		this.masks.forEach((mask, g) => mask && this.#take(g))
	}
	#take(group) {
		const dest = String(this.selected[group]).padStart(3, '0')
		this.#say('Q', `.I${LEVELS[group]}${dest}\r`)
		this.#say('Q', `.BI${dest}\r`)
	}
	press(key) {
		const arg = this.args.readUInt16BE(key * 2)
		if (this.types[key] === 0x14) return this.#say('Q', `.F${String(arg + 1).padStart(3, '0')}\r`)
		this.selected[arg >> 13] = (arg & 0x1fff) + 1
		this.#take(arg >> 13)
	}
	colour(key) {
		const arg = this.args.readUInt16BE(key * 2)
		if (this.types[key] === 0x14) return this.palette[16]
		return this.selected[arg >> 13] === (arg & 0x1fff) + 1 ? this.palette[5] : this.palette[4]
	}
	label(key) {
		const i = this.index.readUInt16LE(key * 2) - 1
		return this.labels.toString('latin1', i * 10, i * 10 + 10)
	}
}

export const KEYS = Array.from({ length: 16 }, (_, i) => i)
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
export async function until(what, check, ms = 5000) {
	const end = Date.now() + ms
	while (Date.now() < end) {
		if (check()) return
		await sleep(10)
	}
	throw new Error(`Timed out waiting until ${what}`)
}

// Runs the plugin the way Companion does: opens announced surfaces, closes disconnected ones
export async function setup(t, port, plugin, panels = [['127.0.0.1', {}]]) {
	const host = { surfaces: new Map(), presses: [], drawn: new Map(), opened: 0, closed: 0, rejected: 0, closeDelay: 20 }
	const panel = new FakePanel()
	await panel.start(port)
	plugin.remote.on('surfacesConnected', async ([info]) => {
		// Companion refuses a surface it thinks is still open
		if (host.surfaces.has(info.surfaceId)) {
			host.rejected++
			plugin.remote.rejectSurface(info)
			return
		}
		const context = {
			keyDownUpById: (id) => host.presses.push(Number(id)),
			disconnect: () => {
				host.closed++
				void surface.close()
				setTimeout(() => host.surfaces.delete(info.surfaceId), host.closeDelay)
			},
		}
		const result = await plugin.openSurface(info.surfaceId, info.pluginInfo, context)
		const surface = result.surface
		await surface.init()
		host.register = result.registerProps
		host.surfaces.set(info.surfaceId, surface)
		host.surface = surface
		host.opened++
		// Companion draws every key again when a surface opens
		for (const props of host.drawn.values()) await surface.draw(new AbortController().signal, props)
	})
	await plugin.init()
	await plugin.remote.startConnections(panels.map(([address, extra], i) => ({ connectionId: `c${i}`, config: { address, ...extra } })))
	t.after(async () => {
		await plugin.destroy()
		panel.stop()
	})
	host.draw = async (key, text, color) => {
		const props = { controlId: String(key), text, color, pressed: false }
		host.drawn.set(key, props)
		await host.surface.draw(new AbortController().signal, props)
	}
	return { panel, host }
}
export const ports = (n) => ({ localPort: 22000 + n, panelPort: 23000 + n, replyTimeout: 150, pollInterval: 200, reconnectDelay: 300 })
