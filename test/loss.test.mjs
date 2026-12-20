import test, { describe } from 'node:test'
import assert from 'node:assert/strict'
import { createPlugin } from '../dist/plugin.js'
import { KEYS, ports, setup, sleep, until } from './fake-panel.mjs'

// Each seed is a different pattern of lost packets
describe('lost packets', { concurrency: 6 }, () => {
for (const seed of [1, 2, 3, 4, 5, 6]) {
	test(`works with 15% of packets lost, pattern ${seed}`, async (t) => {
		const o = ports(10 + seed)
		const { panel, host } = await setup(t, o.panelPort, createPlugin(o))
		await until('the surface opens', () => host.opened === 1)
		for (const k of KEYS) await host.draw(k, `N${k}`, k % 2 ? '#ff0000' : '#00ff00')
		await until('the keys are right', () => panel.hasLayout && KEYS.every((k) => panel.label(k).trim() === `N${k}`))
		await sleep(300)
		panel.seed = seed
		panel.loss = 15
		for (const k of KEYS) {
			panel.press(k)
			await sleep(400)
		}
		await sleep(1500)
		const seen = [...host.presses].sort((a, b) => a - b)
		t.diagnostic(`lost ${panel.dropped} of ${panel.offered}, disconnected ${host.closed} times`)
		// A press can only go missing if the whole connection was lost
		assert.equal(new Set(seen).size, seen.length, `no key twice: ${seen}`)
		if (host.closed === 0) assert.deepEqual(seen, KEYS)
		await until('the surface is open', () => host.surfaces.size === 1)
		const begun = Date.now()
		for (const k of KEYS) await host.draw(k, `M${k}`, '#ff0000')
		await until('a new layout arrives', () => KEYS.every((k) => panel.label(k).trim() === `M${k}`), 25000)
		t.diagnostic(`new layout took ${Date.now() - begun} ms`)
		assert.deepEqual([...panel.stores], [2])
	})
}
})
