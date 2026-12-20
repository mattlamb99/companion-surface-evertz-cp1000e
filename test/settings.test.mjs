import test from 'node:test'
import assert from 'node:assert/strict'
import { createPlugin } from '../dist/plugin.js'
import { KEYS, ports, setup, sleep, until } from './fake-panel.mjs'

// Companion stops and restarts the connection whenever the user saves its settings
for (const [i, closeDelay] of [0, 20, 1500].entries()) {
	test(`changing the key arrangement, when closing takes ${closeDelay} ms`, async (t) => {
		const o = ports(30 + i)
		const plugin = createPlugin(o)
		const { panel, host } = await setup(t, o.panelPort, plugin)
		host.closeDelay = closeDelay
		await until('the surface opens', () => host.opened === 1)
		await host.draw(15, 'last', '#ff0000')
		await until('it draws', () => panel.hasLayout && panel.label(15).trim() === 'last')
		assert.equal(host.register.surfaceLayout.controls['15'].column, 7)

		await plugin.remote.stopConnections(['c0'])
		await plugin.remote.startConnections([{ connectionId: 'c0', config: { address: '127.0.0.1', columns: 16 } }])
		await until('it reopens', () => host.opened === 2, 8000)
		assert.equal(host.closed, 1, 'Companion must be told the old surface closed')
		assert.deepEqual(host.register.surfaceLayout.controls['15'], { row: 0, column: 15 })
		await until('it draws again', () => panel.hasLayout && panel.label(15).trim() === 'last')

		await sleep(300)
		for (const k of KEYS) {
			panel.press(k)
			await sleep(60)
		}
		await sleep(300)
		assert.deepEqual(host.presses, KEYS, 'every key once')
	})
}
