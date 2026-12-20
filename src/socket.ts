import dgram from 'node:dgram'

type Handler = (message: Buffer) => void

/**
 * Panels always answer to a fixed local port, so every panel has to share one socket.
 * Opened by the first panel and closed by the last.
 */
export class SharedSocket {
	static readonly #open = new Map<number, SharedSocket>()

	readonly #port: number
	readonly #handlers = new Map<string, Handler>()
	readonly #socket = dgram.createSocket('udp4')
	readonly #bound: Promise<void>

	private constructor(port: number) {
		this.#port = port
		this.#bound = new Promise((resolve, reject) => {
			this.#socket.once('error', reject)
			this.#socket.bind(port, () => resolve())
		})
		// Network errors after binding just look like lost packets, which are retried
		this.#socket.on('error', () => undefined)
		this.#socket.on('message', (message, from) => this.#handlers.get(from.address)?.(message))
	}

	static async acquire(port: number, address: string, handler: Handler): Promise<SharedSocket> {
		let shared = this.#open.get(port)
		if (!shared) {
			shared = new SharedSocket(port)
			this.#open.set(port, shared)
		}
		if (shared.#handlers.has(address)) throw new Error(`${address} is already set up as another panel`)
		shared.#handlers.set(address, handler)
		try {
			await shared.#bound
		} catch (e) {
			shared.release(address)
			throw e
		}
		return shared
	}

	release(address: string): void {
		if (!this.#handlers.delete(address) || this.#handlers.size > 0) return
		if (SharedSocket.#open.get(this.#port) === this) SharedSocket.#open.delete(this.#port)
		this.#socket.close()
	}

	send(message: Buffer, port: number, address: string): void {
		this.#socket.send(message, port, address, () => undefined)
	}
}
