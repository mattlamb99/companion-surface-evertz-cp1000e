/**
 * Builds the key layout file the panel understands: labels, key types and backlight colours.
 *
 * The panel only offers three usable backlight colours at a time, through different key types:
 *  - "salvo" keys, all in one idle colour
 *  - "destination" keys which are not selected, all in a second colour
 *  - "destination" keys which are selected, in a third colour. Each needs a level group of its own.
 */
export const KEY_COUNT = 16
const REST_GROUP = 7
const MAX_SELECTED = 7
const LEVELS = 'VABCDEFG'
const KEY_SALVO = 0x14
const KEY_DEST = 0x0b

export interface KeyState {
	text: string
	/** 0xRRGGBB */
	rgb: number
}

export interface BuiltLayout {
	data: Buffer
	/** Backlight code each key ends up with */
	colours: number[]
	/** Keys which change colour when pressed, so need the layout sending again */
	changesOnPress: boolean[]
	/** Messages the panel sends by itself while loading this layout */
	announcements: string[]
}

/** Backlight codes. There is a red and a green light, each off, dim or bright */
export const Backlight = {
	Off: 0x00,
	DimGreen: 0x03,
	DimRed: 0x0c,
	DimYellow: 0x0f,
	Green: 0x33,
	YellowGreen: 0x3f,
	Red: 0xcc,
	Orange: 0xcf,
	Yellow: 0xff,
} as const

/** Pick the backlight closest to a colour. The panel has no blue, so blues come out yellow-green */
export function pickBacklight(rgb: number, hasText: boolean, idle: number): number {
	const r = (rgb >> 16) & 0xff
	const g = (rgb >> 8) & 0xff
	const b = rgb & 0xff
	const max = Math.max(r, g, b)
	const d = max - Math.min(r, g, b)
	if (max < 40) return hasText ? idle : Backlight.Off

	const dim = max < 140
	const yellow = dim ? Backlight.DimYellow : Backlight.Yellow
	if (d < max / 4) return yellow

	let hue: number
	if (max === r) hue = 60 * ((g - b) / d)
	else if (max === g) hue = 120 + 60 * ((b - r) / d)
	else hue = 240 + 60 * ((r - g) / d)
	if (hue < 0) hue += 360

	if (hue < 18 || hue >= 330) return dim ? Backlight.DimRed : Backlight.Red
	if (hue < 45) return dim ? Backlight.DimYellow : Backlight.Orange
	if (hue < 70) return yellow
	if (hue >= 90 && hue < 180) return dim ? Backlight.DimGreen : Backlight.Green
	return dim ? Backlight.DimYellow : Backlight.YellowGreen
}

function lightLevel(code: number, shift: number): number {
	return ((code >> (shift + 4)) & 3 ? 2 : 0) + ((code >> shift) & 3 ? 1 : 0)
}
function distance(a: number, b: number): number {
	const green = lightLevel(a, 0) - lightLevel(b, 0)
	const red = lightLevel(a, 2) - lightLevel(b, 2)
	return green * green + red * red
}

/** Fit text to the key: two lines of five characters, returned as one ten character string */
export function formatLabel(text: string): string {
	const s = text
		.replaceAll('\\n', '\n')
		.replaceAll('\r', '')
		.normalize('NFKD')
		.replace(/[\u0300-\u036f]/g, '')
		.replace(/[^\n\x20-\x7e]/gu, (c) => (/\s/u.test(c) ? ' ' : '?'))
		.trim()

	let first = s
	let second = ''
	const newline = s.indexOf('\n')
	if (newline >= 0) {
		first = s.slice(0, newline).trim()
		second = s
			.slice(newline + 1)
			.replace(/\s+/g, ' ')
			.trim()
	} else if (s.length > 5) {
		// Keep as many whole words as fit on the first line. If the first word is too long, shorten it
		// and start the second line at the next word. Only a single long word is cut in two
		let cut = s.lastIndexOf(' ', 5)
		if (cut < 0) cut = s.indexOf(' ')
		if (cut < 0) cut = 5
		first = s.slice(0, cut)
		second = s.slice(cut).trim()
	}
	return first.slice(0, 5).padEnd(5) + second.slice(0, 5).padEnd(5)
}

function record(id: number, data: Buffer): Buffer {
	const header = Buffer.alloc(3)
	header.writeUInt8(id, 0)
	header.writeUInt16BE(data.length, 1)
	return Buffer.concat([header, data])
}

export function buildLayout(keys: readonly KeyState[], idle: number): BuiltLayout {
	const wanted = keys.map((k) => pickBacklight(k.rgb, k.text.trim() !== '', idle))

	// Rank the colours by how many keys use them. A Map keeps first-use order for ties
	const counts = new Map<number, number>()
	for (const c of wanted) counts.set(c, (counts.get(c) ?? 0) + 1)
	const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]).map((e) => e[0])
	const salvoColour = ranked[0]
	const destColour = ranked[1] ?? salvoColour
	const selectedColour: number | undefined = ranked[2]

	const keyTypes = Buffer.alloc(0x800)
	const keyArgs = Buffer.alloc(0x1000)
	const labels = Buffer.alloc(0x258)
	const labelIndex = Buffer.alloc(0x78)
	const groupMasks = Buffer.alloc(16)
	const groupSelection = Buffer.alloc(16)

	const colours: number[] = []
	const changesOnPress: boolean[] = []
	const announcements: string[] = []

	for (let i = 0; i < KEY_COUNT; i++) {
		let colour = wanted[i]
		const group = announcements.length
		const selected = colour === selectedColour && group < MAX_SELECTED
		if (!selected && colour !== salvoColour && colour !== destColour) {
			colour = distance(colour, salvoColour) <= distance(colour, destColour) ? salvoColour : destColour
		}

		let changes = false
		if (selected) {
			keyTypes[i] = KEY_DEST
			keyArgs.writeUInt16BE(i | (group << 13), i * 2)
			groupMasks.writeUInt16BE(1 << group, group * 2)
			groupSelection.writeUInt16BE(i + 1, group * 2)
			announcements.push(`I${LEVELS[group]}${String(i + 1).padStart(3, '0')}`)
		} else if (colour === salvoColour) {
			keyTypes[i] = KEY_SALVO
			keyArgs.writeUInt16BE(i, i * 2)
		} else {
			keyTypes[i] = KEY_DEST
			keyArgs.writeUInt16BE(i | (REST_GROUP << 13), i * 2)
			groupMasks.writeUInt16BE(1 << REST_GROUP, REST_GROUP * 2)
			groupSelection.writeUInt16BE(20, REST_GROUP * 2) // A destination no key uses
			changes = true
		}
		colours.push(colour)
		changesOnPress.push(changes)
		labels.write(formatLabel(keys[i].text), i * 10, 'latin1')
		labelIndex.writeUInt16LE(i + 1, i * 2)
	}

	const palette = Buffer.alloc(20)
	palette[4] = destColour
	palette[5] = selectedColour ?? destColour
	palette[16] = salvoColour
	palette[17] = salvoColour // Shown for a few seconds after a press

	const levelNames = Buffer.from([0, 8, 1, ...Buffer.from(LEVELS, 'latin1')])
	const destinations = [Buffer.from([0, 20, 4, 1])]
	for (let i = 1; i <= 20; i++) {
		destinations.push(Buffer.from(`D${String(i).padStart(3, '0')}`, 'latin1'), Buffer.from([0, i]))
	}

	const body = Buffer.concat([
		record(
			0x64,
			Buffer.concat([
				Buffer.alloc(0x80),
				keyTypes,
				keyArgs,
				labels,
				labelIndex,
				Buffer.alloc(4),
				palette,
				Buffer.alloc(20),
			]),
		),
		record(0x65, Buffer.concat([groupMasks, groupSelection])),
		record(0x66, levelNames),
		record(0x67, Buffer.concat(destinations)),
	])
	const header = Buffer.alloc(12)
	header.writeUInt32BE(body.length + header.length, 2)

	return { data: Buffer.concat([header, body]), colours, changesOnPress, announcements }
}
