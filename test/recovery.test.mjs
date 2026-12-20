import test from 'node:test'
import assert from 'node:assert/strict'
import dgram from 'node:dgram'
import { createPlugin } from '../dist/plugin.js'
import { ports, setup, sleep, until } from './fake-panel.mjs'

test('recovers from a lost layout and an unplugged panel', async (t) => {
	const o = ports(3)
	const { panel, host } = await setup(t, o.panelPort, createPlugin(o))
	await until('the surface opens', () => host.opened === 1)
	await host.draw(0, 'one', '#ff0000')
	await until('it draws', () => panel.hasLayout && panel.label(0).trim() === 'one')
	panel.hasLayout = false
	await until('the layout is sent again', () => panel.hasLayout)

	panel.mute = true
	await until('the surface closes', () => host.closed === 1)
	panel.hasLayout = false
	panel.mute = false
	await until('the surface reopens', () => host.opened === 2)
	await until('it draws again', () => panel.hasLayout && panel.label(0).trim() === 'one')

	panel.press(0)
	await until('the press arrives', () => host.presses.length > 0)
	await sleep(200)
	assert.deepEqual(host.presses, [0], 'the old surface must not report it too')
})

test('waits for a busy port, and frees it when stopped', async (t) => {
	const o = ports(4)
	const blocker = dgram.createSocket('udp4')
	await new Promise((r) => blocker.bind(o.localPort, r))
	const plugin = createPlugin(o)
	const { host } = await setup(t, o.panelPort, plugin)
	await sleep(500)
	assert.equal(host.opened, 0)
	await new Promise((r) => blocker.close(r))
	await until('it connects once the port is free', () => host.opened === 1)
	await plugin.remote.stopConnections(['c0'])
	const again = dgram.createSocket('udp4')
	await new Promise((resolve, reject) => again.once('error', reject).bind(o.localPort, resolve))
	await new Promise((r) => again.close(r))
})

test('a missing panel does not stop another one working', async (t) => {
	const o = ports(5)
	const { host } = await setup(t, o.panelPort, createPlugin(o), [
		['127.0.0.2', {}],
		['127.0.0.1', { columns: 16 }],
	])
	await until('the good panel opens', () => host.opened === 1)
	assert.equal(host.register.surfaceLayout.controls['15'].column, 15)
})
