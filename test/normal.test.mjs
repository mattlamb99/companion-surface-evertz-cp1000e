import test from 'node:test'
import assert from 'node:assert/strict'
import { createPlugin } from '../dist/plugin.js'
import { KEYS, ports, setup, sleep, until } from './fake-panel.mjs'

const colourOf = (k) => (k < 8 ? ['#00ff00', 0x33] : k < 13 ? ['#000000', 0x0f] : ['#ff0000', 0xcc])

test('labels, colours and every key', async (t) => {
	const o = ports(1)
	const { panel, host } = await setup(t, o.panelPort, createPlugin(o))
	await until('the surface opens', () => host.opened === 1)
	for (const k of KEYS) await host.draw(k, `KEY${k + 1}\nab`, colourOf(k)[0])
	const right = () => panel.hasLayout && KEYS.every((k) => panel.colour(k) === colourOf(k)[1] && panel.label(k) === `KEY${k + 1}`.padEnd(5) + 'ab   ')
	await until('the keys are right', right)
	await sleep(500)
	assert.deepEqual(host.presses, [], 'loading must not count as presses')

	for (const k of KEYS) {
		panel.press(k)
		await sleep(120)
	}
	await sleep(500)
	assert.deepEqual(host.presses, KEYS)
	await until('colours are restored', right)

	const loads = panel.loads
	await host.draw(0, 'KEY1\nab', '#00ff00')
	await sleep(300)
	assert.equal(panel.loads, loads, 'an unchanged key must not reload the layout')
	assert.deepEqual([...panel.stores], [2], 'must never write to flash')

	await host.surface.showStatus(new AbortController().signal, null, 'Please wait')
	await until('the status shows', () => panel.label(0) === 'Pleas' + 'e    ' && panel.label(1).trim() === 'wait')
})
