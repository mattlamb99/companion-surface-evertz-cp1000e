import test from 'node:test'
import assert from 'node:assert/strict'
import { validateSurfaceLayout } from '@companion-surface/base'
import { Backlight as B, buildLayout, formatLabel, pickBacklight } from '../dist/layout.js'
import { createRegisterProps, parseColour } from '../dist/surface.js'

test('labels fit two lines of five', () => {
	for (const [text, want] of [
		['', '          '],
		['Play', 'Play      '],
		['Camera 1', 'Camer1    '],
		['Entrance Lights', 'EntraLight'],
		['Office Lamp', 'OfficLamp '],
		['LavaLamp Switch', 'LavaLSwitc'],
		['Stair Lights', 'StairLight'],
		['Go to lobby', 'Go tolobby'],
		['Kettle', 'Kettle    '],
		['1579.8', '1579.8    '],
		['Cam 12', 'Cam  12   '],
		['Lounge\nLights on', 'LoungLight'],
		['A\\nB', 'A    B    '],
		['Caf\u00e9 \u{1f4a1}', 'Cafe ?    '],
	])
		assert.equal(formatLabel(text), want, JSON.stringify(text))
})
test('colours map to the nearest backlight', () => {
	const pick = (rgb, text = true) => pickBacklight(rgb, text, B.DimYellow)
	assert.equal(pick(0xff0000), B.Red)
	assert.equal(pick(0x00ff00), B.Green)
	assert.equal(pick(0x800000), B.DimRed)
	assert.equal(pick(0x006600), B.DimGreen)
	assert.equal(pick(0xffffff), B.Yellow)
	assert.equal(pick(0xffa500), B.Orange)
	assert.equal(pick(0), B.DimYellow)
	assert.equal(pick(0, false), B.Off)
	assert.equal(parseColour('#12ab3F'), 0x12ab3f)
	assert.equal(parseColour(undefined), 0)
})
test('no more than three colours, and seven keys in the third', () => {
	const rgb = [0xff0000, 0x00ff00, 0xffff00, 0x800000, 0x006600]
	const many = buildLayout(Array.from({ length: 16 }, (_, i) => ({ text: 'x', rgb: rgb[i % 5] })), 0)
	assert.ok(new Set(many.colours).size <= 3)
	assert.ok(many.announcements.length <= 7)
})
test('Companion accepts the key arrangement', () => {
	for (const columns of [8, 16]) {
		const { surfaceLayout } = createRegisterProps(columns, 'x')
		validateSurfaceLayout(surfaceLayout)
		assert.deepEqual(surfaceLayout.controls['15'], { row: columns === 8 ? 1 : 0, column: columns - 1 })
	}
})
