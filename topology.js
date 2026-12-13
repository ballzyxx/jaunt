"use strict";

// Wall check for jaunt. It reads the TERA server's own ground map, so it only works on a PC that has the
// server files: <server>\Topology and <server>\Executable\Bin\Datasheet\AreaList.xml.
// Without them jaunt works as before.
//
// How the map files work:
// - Topology\x{X}y{Y}.idx/.geo: one tile is 120 x 120 squares of 8 x 8 cells. A cell is 16 x 16 units,
//   so a tile is 15360 units wide. Tile X = the continent's originZoneX + floor(x / 15360), the same for Y.
// - .idx: for each square (x-major), a uint32 (how many floors the whole square has), then 64 uint16:
//   how many floors each cell has.
// - .geo: all floors in that order, 4 bytes each: int16 floor height, uint16 free room above it (32767 = open sky).
// - AreaList.xml: <Continent originZoneX originZoneY> and the <ChannelContinent id> zones inside it.

const fs = require("fs");
const path = require("path");

const TILE = 15360;
const SQUARE = 128;
const CELL = 16;
const SQUARES = 120;
const CELLS = 8;
const SQUARE_BYTES = 4 + CELLS * CELLS * 2;
const NO_FLOOR = -32768;
const MAX_TILES = 6; // about 6 MB each

const STEP = 8; // check the path every half cell
const MAX_CLIMB = 40; // a higher step up than this (about 1.6 m) counts as a wall
const MIN_ROOM = 60; // a gap lower than this counts as blocked
const BACK_OFF = 16; // stop this far before whatever is in the way

// The highest floor you can stand on from height z: not more than MAX_CLIMB above it, with room for the character.
// A drop of more than MAX_CLIMB needs open space from that floor up past you: a ledge has it, but a floor under
// something solid (Velika's underground under its buildings, the space under a ramp) does not, so that is a wall.
function standOn(floors, z) {
	let best = null;
	for (const [floorZ, room] of floors) {
		const canDrop = floorZ >= z - MAX_CLIMB || floorZ + room >= z + MIN_ROOM;
		if (floorZ <= z + MAX_CLIMB && room >= MIN_ROOM && canDrop && (best === null || floorZ > best)) {
			best = floorZ;
		}
	}
	return best;
}

class Topology {
	constructor(serverPath) {
		this.origins = new Map();
		this.tiles = new Map();
		this.topoDir = path.join(serverPath, "Topology");

		const areaList = [
			path.join(serverPath, "Executable", "Bin", "Datasheet", "AreaList.xml"),
			path.join(serverPath, "Bin", "Datasheet", "AreaList.xml"),
			path.join(serverPath, "Datasheet", "AreaList.xml")
		].find(f => fs.existsSync(f));
		if (!areaList || !fs.existsSync(this.topoDir)) return;

		// Every zone id (continent or channel continent) -> its continent's tile origin.
		const xml = fs.readFileSync(areaList, "utf8").replace(/<!--[\s\S]*?-->/g, "");
		let origin = null;
		for (const m of xml.matchAll(/<(\/?)(Continent|ChannelContinent)\b([^>]*)>/g)) {
			if (m[2] === "Continent") {
				if (m[1]) {
					origin = null;
					continue;
				}
				const ox = /\boriginZoneX="(-?\d+)"/.exec(m[3]);
				const oy = /\boriginZoneY="(-?\d+)"/.exec(m[3]);
				origin = ox && oy ? { "x": Number(ox[1]), "y": Number(oy[1]) } : null;
			}
			const id = /\bid="(\d+)"/.exec(m[3]);
			if (!m[1] && id && origin) {
				this.origins.set(Number(id[1]), origin);
			}
		}
	}

	get ready() {
		return this.origins.size > 0;
	}

	tile(x, y) {
		const key = `${x},${y}`;
		if (this.tiles.has(key)) {
			const t = this.tiles.get(key);
			this.tiles.delete(key);
			this.tiles.set(key, t);
			return t;
		}

		let t = null;
		try {
			const base = path.join(this.topoDir, `x${x}y${y}`);
			const idx = fs.readFileSync(`${base}.idx`);
			const geo = fs.readFileSync(`${base}.geo`);
			if (idx.length === SQUARES * SQUARES * SQUARE_BYTES) {
				// Where each square's floors start in .geo
				const first = new Uint32Array(SQUARES * SQUARES);
				let n = 0;
				for (let s = 0; s < SQUARES * SQUARES; s++) {
					first[s] = n;
					n += idx.readUInt32LE(s * SQUARE_BYTES);
				}
				if (n * 4 === geo.length) {
					t = { idx, geo, first };
				}
			}
		} catch (e) {
			t = null; // no map for this tile
		}

		this.tiles.set(key, t);
		if (this.tiles.size > MAX_TILES) {
			this.tiles.delete(this.tiles.keys().next().value);
		}
		return t;
	}

	// The floors at a spot as [height, room above], or null when there is no map for it.
	floorsAt(zone, x, y) {
		const origin = this.origins.get(zone);
		if (!origin) return null;

		const tx = Math.floor(x / TILE);
		const ty = Math.floor(y / TILE);
		const t = this.tile(origin.x + tx, origin.y + ty);
		if (!t) return null;

		const lx = x - tx * TILE;
		const ly = y - ty * TILE;
		const sx = Math.min(SQUARES - 1, Math.floor(lx / SQUARE));
		const sy = Math.min(SQUARES - 1, Math.floor(ly / SQUARE));
		const cx = Math.min(CELLS - 1, Math.floor((lx - sx * SQUARE) / CELL));
		const cy = Math.min(CELLS - 1, Math.floor((ly - sy * SQUARE) / CELL));
		const s = sx * SQUARES + sy;
		const c = cx * CELLS + cy;

		const counts = s * SQUARE_BYTES + 4;
		let at = t.first[s];
		for (let i = 0; i < c; i++) {
			at += t.idx.readUInt16LE(counts + i * 2);
		}
		const floors = [];
		for (let k = t.idx.readUInt16LE(counts + c * 2); k > 0; k--, at++) {
			const z = t.geo.readInt16LE(at * 4);
			if (z !== NO_FLOOR) {
				floors.push([z, t.geo.readUInt16LE(at * 4 + 2)]);
			}
		}
		return floors;
	}

	// How far you can go from `from` along `angle` (up to `distance`) before walking into something:
	// a wall, a building, a step up higher than MAX_CLIMB, or a gap lower than MIN_ROOM. Ledges you may drop off.
	// Returns { distance, z, blocked } with z = the floor height there,
	// or null when there's no map for where you stand (then jaunt does what it did before).
	clearPath(zone, from, angle, distance) {
		const startFloors = this.floorsAt(zone, from.x, from.y);
		if (!startFloors) return null;
		let z = standOn(startFloors, from.z);
		if (z === null) return null; // in the air or off the map: don't guess

		const cos = Math.cos(angle);
		const sin = Math.sin(angle);
		const steps = [{ "d": 0, z }];
		let blocked = false;

		for (let d = Math.min(STEP, distance); d > 0;) {
			const floors = this.floorsAt(zone, from.x + cos * d, from.y + sin * d);
			const next = floors ? standOn(floors, z) : null;
			if (next === null) {
				blocked = true;
				break;
			}
			z = next;
			steps.push({ d, z });
			if (d >= distance) break;
			d = Math.min(d + STEP, distance);
		}

		if (!blocked) {
			return { distance, z, "blocked": false };
		}

		const want = steps[steps.length - 1].d - BACK_OFF;
		let stop = steps[0];
		for (const s of steps) {
			if (s.d <= want) stop = s;
		}
		return { "distance": stop.d, "z": stop.z, "blocked": true };
	}
}

module.exports = Topology;
