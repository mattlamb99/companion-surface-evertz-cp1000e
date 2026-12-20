import EventEmitter from 'node:events'
import {
	createModuleLogger,
	type DetectionSurfaceInfo,
	type OpenSurfaceResult,
	type RemoteSurfaceConnectionInfo,
	type SomeCompanionInputField,
	type SurfaceContext,
	type SurfacePlugin,
	type SurfacePluginRemote,
	type SurfacePluginRemoteEvents,
} from '@companion-surface/base'
import { Backlight } from './layout.js'
import { defaultPanelOptions, PanelLink, type PanelOptions } from './panel.js'
import { createRegisterProps, EvertzSurface } from './surface.js'

export interface PanelInfo {
	connectionId: string
	address: string
	columns: number
}

const logger = createModuleLogger('EvertzCP1000E')

class EvertzRemote extends EventEmitter<SurfacePluginRemoteEvents<PanelInfo>> implements SurfacePluginRemote<PanelInfo> {
	readonly configFields: SomeCompanionInputField[] = [
		{
			id: 'address',
			type: 'textinput',
			label: 'Panel IP address',
			default: '',
			regex: '/^[A-Za-z0-9.\\-]+$/',
		},
		{
			id: 'columns',
			type: 'dropdown',
			label: 'Key arrangement',
			description: 'One row of 16 needs the button grid in Companion to be 16 columns wide',
			choices: [
				{ id: 8, label: '2 rows of 8' },
				{ id: 16, label: '1 row of 16' },
			],
			default: 8,
		},
		{
			id: 'idleColour',
			type: 'dropdown',
			label: 'Backlight for black buttons with text',
			choices: [
				{ id: Backlight.DimYellow, label: 'Dim yellow' },
				{ id: Backlight.DimGreen, label: 'Dim green' },
				{ id: Backlight.DimRed, label: 'Dim red' },
				{ id: Backlight.Off, label: 'Off' },
			],
			default: Backlight.DimYellow,
		},
	]
	readonly checkConfigMatchesExpression = '$(objA:address) == $(objB:address)'

	readonly links = new Map<string, PanelLink>()
	readonly #rejections = new Map<string, number>()
	readonly #overrides: Partial<PanelOptions>

	constructor(overrides: Partial<PanelOptions>) {
		super()
		this.#overrides = overrides
	}

	async startConnections(connections: RemoteSurfaceConnectionInfo[]): Promise<void> {
		for (const { connectionId, config } of connections) {
			await this.stopConnections([connectionId])

			const address = String(config.address ?? '').trim()
			if (!address) {
				logger.warn('A panel has no address set')
				continue
			}
			const info: PanelInfo = { connectionId, address, columns: Number(config.columns) === 16 ? 16 : 8 }
			const link = new PanelLink({
				...defaultPanelOptions,
				address,
				idleColour: Number(config.idleColour ?? Backlight.DimYellow),
				...this.#overrides,
			})
			link.on('log', (level, message) => logger[level](message))
			link.on('online', () => {
				this.#rejections.delete(connectionId)
				this.#announce(info)
			})
			this.links.set(connectionId, link)
			link.start()
		}
	}

	async stopConnections(connectionIds: string[]): Promise<void> {
		await Promise.all(
			connectionIds.map(async (id) => {
				const link = this.links.get(id)
				this.links.delete(id)
				await link?.stop()
			}),
		)
	}

	#announce(info: PanelInfo): void {
		this.emit('surfacesConnected', [
			{
				deviceHandle: info.connectionId,
				surfaceId: `evertz-cp1000e-${info.address}`,
				description: 'Evertz CP-1000E',
				pluginInfo: info,
			},
		])
	}

	rejectSurface(surface: DetectionSurfaceInfo<PanelInfo>): void {
		// After a settings change, Companion may still be closing the old surface. Offer it again a few times
		const info = surface.pluginInfo
		const link = this.links.get(info.connectionId)
		const count = (this.#rejections.get(info.connectionId) ?? 0) + 1
		if (!link || count > 5) return
		this.#rejections.set(info.connectionId, count)
		setTimeout(() => {
			if (link.online && this.links.get(info.connectionId) === link) this.#announce(info)
		}, 1000).unref()
	}
}

export function createPlugin(overrides: Partial<PanelOptions> = {}): SurfacePlugin<PanelInfo> {
	const remote = new EvertzRemote(overrides)
	return {
		remote,
		async init(): Promise<void> {},
		async destroy(): Promise<void> {
			await remote.stopConnections([...remote.links.keys()])
		},
		async openSurface(surfaceId: string, info: PanelInfo, context: SurfaceContext): Promise<OpenSurfaceResult> {
			const link = remote.links.get(info.connectionId)
			if (!link) throw new Error('This panel is no longer set up')
			return {
				surface: new EvertzSurface(surfaceId, link, context),
				registerProps: createRegisterProps(info.columns, info.address),
			}
		},
	}
}
