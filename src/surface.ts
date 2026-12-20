import type { SurfaceContext, SurfaceDrawProps, SurfaceInstance, SurfaceRegisterProps } from '@companion-surface/base'
import { KEY_COUNT } from './layout.js'
import { emptyKeys, type PanelLink } from './panel.js'

export function createRegisterProps(columns: number, location: string): SurfaceRegisterProps {
	const controls: SurfaceRegisterProps['surfaceLayout']['controls'] = {}
	for (let i = 0; i < KEY_COUNT; i++) {
		controls[String(i)] = { row: Math.floor(i / columns), column: i % columns }
	}
	return {
		brightness: false,
		surfaceLayout: { stylePresets: { default: { text: true, colors: 'hex' } }, controls },
		// Digits 1 to 9 then 0 on the first ten keys, with the entered code on the last
		pincodeMap: {
			type: 'single-page',
			pincode: '15',
			1: '0',
			2: '1',
			3: '2',
			4: '3',
			5: '4',
			6: '5',
			7: '6',
			8: '7',
			9: '8',
			0: '9',
		},
		configFields: null,
		location,
	}
}

export class EvertzSurface implements SurfaceInstance {
	readonly surfaceId: string
	readonly productName = 'Evertz CP-1000E'
	readonly #link: PanelLink
	readonly #context: SurfaceContext

	constructor(surfaceId: string, link: PanelLink, context: SurfaceContext) {
		this.surfaceId = surfaceId
		this.#link = link
		this.#context = context
	}

	// The panel only reports presses, so each one becomes a quick tap
	readonly #onPress = (key: number): void => this.#context.keyDownUpById(String(key))
	readonly #onOffline = (reason: Error): void => this.#context.disconnect(reason)

	async init(): Promise<void> {
		if (!this.#link.online) throw new Error('The panel went away')
		this.#link.on('press', this.#onPress)
		this.#link.on('offline', this.#onOffline)
	}

	async close(): Promise<void> {
		this.#link.off('press', this.#onPress)
		this.#link.off('offline', this.#onOffline)
		this.#link.setAllKeys(emptyKeys())
	}

	async updateConfig(): Promise<void> {
		// All settings belong to the connection
	}

	async ready(): Promise<void> {}

	async setBrightness(): Promise<void> {
		// Not supported by the panel
	}

	async blank(): Promise<void> {
		this.#link.setAllKeys(emptyKeys())
	}

	async draw(signal: AbortSignal, props: SurfaceDrawProps): Promise<void> {
		if (signal.aborted) return
		this.#link.setKey(Number(props.controlId), { text: props.text ?? '', rgb: parseColour(props.color) })
	}

	async showStatus(signal: AbortSignal, _cards: unknown, message: string): Promise<void> {
		if (signal.aborted) return
		// Spread the message over the keys, a word to each
		const words = message.split(/\s+/).filter(Boolean)
		const keys = emptyKeys()
		for (const [i, key] of keys.entries()) key.text = words[i] ?? ''
		this.#link.setAllKeys(keys)
	}
}

export function parseColour(colour: string | undefined): number {
	const match = /^#?([0-9a-f]{6})/i.exec(colour ?? '')
	return match ? parseInt(match[1], 16) : 0
}
