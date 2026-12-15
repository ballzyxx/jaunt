/* eslint-disable no-param-reassign, no-nested-ternary */

const fs = require("fs");
const path = require("path");
const Topology = require("./topology");
const { DefaultSettings } = require("./settings_migrator");

// Jaunts shorter than this (about 2 m) because something is in the way are not done at all.
const MIN_JAUNT = 50;
// Cooldown limits in ms. Toolbox timers can't wait longer than about 24 days: a bigger value made every
// jaunt fail halfway (the greeting went to the server and the cooldown never ended).
const COOLDOWN_MIN = 500;
const COOLDOWN_MAX = 60000;

String.prototype.clr = function(p1) {
	return `<font color='#${p1}'>${this}</font>`;
};

module.exports = function ff(mod) {
	const _m = {
		"h": [],
		"b": [],
		"x": [],
		"u1": 999999999,
		"u2": 899999999
	};

	// A saved cooldown outside the limits goes back to the default.
	if (!Number.isInteger(mod.settings.cooldown) || mod.settings.cooldown < COOLDOWN_MIN || mod.settings.cooldown > COOLDOWN_MAX) {
		mod.settings.cooldown = DefaultSettings.cooldown;
	}

	// Toolbox timers stop when the mod is unloaded. Plain setTimeout kept going and could still
	// send a blink after "jaunt off", a reload or a character switch.
	const timers = new Set();
	function later(fn, ms) {
		const t = mod.setTimeout(() => {
			timers.delete(t);
			fn();
		}, ms);
		timers.add(t);
		return t;
	}

	// Wall check: the server's ground map (see topology.js). The server folder comes from the "serverPath"
	// setting, or else from a server-path.txt file next to this one (Toolbox never overwrites that file).
	let topo = null;
	let topoPath = null;
	// Said once per login when the wall check is on but this PC has no server files (other people).
	let noMapWarned = false;
	function serverPath() {
		if (mod.settings.serverPath) return mod.settings.serverPath;
		try {
			return fs.readFileSync(path.join(__dirname, "server-path.txt"), "utf8").trim();
		} catch (e) {
			return "";
		}
	}
	function topology() {
		const p = serverPath();
		if (!p) return null;
		if (p !== topoPath) {
			topoPath = p;
			try {
				topo = new Topology(p);
			} catch (e) {
				topo = null;
			}
			if (!topo || !topo.ready) {
				mod.command.message(`Wall check: no server map files found in ${p}.`.clr("FF0202"));
			}
		}
		return topo && topo.ready ? topo : null;
	}

	// Shortens the jaunt from loc to _m.z so you stop before walls and buildings, and puts you on the floor there.
	// Returns false when there's no room to jaunt at all, else { floor: the landing height is the real floor,
	// shortened: something was in the way }.
	function checkWalls(loc) {
		const unchecked = { "floor": false, "shortened": false };
		if (!mod.settings.walls) return unchecked;
		const t = topology();
		if (!t) {
			if (!noMapWarned && !serverPath()) {
				noMapWarned = true;
				mod.command.message("Wall check is on, but this PC has no server map files, so jaunt can't stop you before walls. (jaunt walls turns the check off.)".clr("FFD700"));
			}
			return unchecked;
		}

		const dx = _m.z.x - loc.x;
		const dy = _m.z.y - loc.y;
		const angle = Math.atan2(dy, dx);
		const r = t.clearPath(mod.game.me.zone || _m.zone, loc, angle, Math.hypot(dx, dy));
		if (!r) return unchecked; // no map here: jaunt as before

		if (mod.settings.debug) {
			mod.command.message(`Wall check: ${Math.round(r.distance)} of ${Math.round(Math.hypot(dx, dy))}${r.blocked ? " (blocked)" : ""}, floor ${r.z}`);
		}
		if (r.distance < MIN_JAUNT) return false;
		_m.z = { "x": loc.x + Math.cos(angle) * r.distance, "y": loc.y + Math.sin(angle) * r.distance, "z": r.z + 25 };
		return { "floor": true, "shortened": r.blocked };
	}

	// How far apart two angles are (0 to PI). Angles jump from +PI to -PI when you face west,
	// so a plain subtraction there said a mob straight ahead was not in front of you.
	function angleGap(a, b) {
		const d = Math.abs(a - b) % (2 * Math.PI);
		return d > Math.PI ? 2 * Math.PI - d : d;
	}

	// Class number from the templateId: 0 Warrior, 1 Lancer, 6 Priest, 7 Mystic, 10 Brawler, ...
	function setCharacter(templateId) {
		_m.m = [1, 10].includes(_m.i = (templateId - 10101) % 100) ? 1 : [6, 7].includes(_m.i) ? 0 : -1;
		_m.g = [{ "gameId": mod.game.me.gameId }];
	}

	mod.hook("S_LOGIN", mod.majorPatchVersion >= 114 ? 15 : 14, ({ templateId }) => {
		setCharacter(templateId);

		if (mod.settings.enable) {
			load();
		}
	});

	// mod.game is shared by all mods and outlives this one, so the destructor removes this again.
	const onLeaveGame = () => {
		unload(false);
		// Toolbox stops all timers on leaving the game, so the 30 s "itank" timer would never remove it.
		stopItank();
		noMapWarned = false;
	};
	mod.game.on("leave_game", onLeaveGame);

	mod.command.add(["jaunt"], (p1, p2, p3) => {
		switch (p1 ? p1 = p1.toLowerCase() : p1) {
			case undefined:
				if ((mod.settings.enable = !mod.settings.enable) === true) {
					load();
				} else {
					unload(true);
				}
				return mod.command.message(`Module ${mod.settings.enable ? "enabled".clr("15FF02") : "disabled".clr("FF0202")}.`);
			case "on":
				if (mod.settings.enable) {
					return mod.command.message("Module is already enabled.".clr("FF0202"));
				}
				load();
				return mod.command.message(`Module ${(mod.settings.enable = !mod.settings.enable) === true ? "enabled.".clr("15FF02") : ""}`);
			case "off":
				if (!mod.settings.enable) {
					return mod.command.message("Module is already disabled.".clr("FF0202"));
				}
				unload(true);
				return mod.command.message(`Module ${(mod.settings.enable = !mod.settings.enable) === false ? "disabled.".clr("FF0202") : ""}`);
			case "debug":
				if (p2) {
					switch (p2) {
						case "i":
							return mod.command.message(`Debug: _m.i = ${_m.i = Number(p3)}`);
						case "m":
							return mod.command.message(`Debug: _m.m = ${_m.m = Number(p3)}`);
					}
				}
				return mod.command.message(`Module debugging ${(mod.settings.debug = !mod.settings.debug) === true ? "enabled.".clr("15FF02") : "disabled.".clr("FF0202")}`);
			case "walls":
				mod.settings.walls = !mod.settings.walls;
				if (mod.settings.walls && !topology()) {
					noMapWarned = true;
					return mod.command.message("Wall check enabled, but it needs the server's map files: put the server folder in server-path.txt (or the serverPath setting).".clr("FFD700"));
				}
				return mod.command.message(`Wall check ${mod.settings.walls ? "enabled".clr("15FF02") : "disabled".clr("FF0202")}.`);
			case "unstuck":
				if (!_m.p) {
					return mod.command.message("Move a step first, then try again.".clr("FF0202"));
				}
				if (!_m.s) {
					return mod.command.message("Unstuck works after your next loading screen (it takes you back to where you loaded in).".clr("FF0202"));
				}
				mod.send("C_PLAYER_LOCATION", 5, { ..._m.p, "loc": _m.s, "w": 0, "dest": _m.s, "type": 7, "time": _m.p.time - _m.t + Date.now() - 50 });
				mod.send("S_INSTANT_MOVE", 3, { "gameId": mod.game.me.gameId, "loc": _m.s, "w": 0 });
				later(() => {
					if ((_m.s.z - _m.p.loc.z) > 100) {
						const v1 = { ..._m.s, "z": _m.s.z + 100 };

						mod.send("C_PLAYER_LOCATION", 5, { ..._m.p, "loc": v1, "w": 0, "dest": v1, "type": 7, "time": _m.p.time - _m.t + Date.now() - 50 });
						mod.send("S_INSTANT_MOVE", 3, { "gameId": mod.game.me.gameId, "loc": v1, "w": 0 });
					}
				}, 50);
				return;
			default:
				if (!p2) {
					return mod.command.message("No parameter.".clr("FF0202"));
				} else if (isNaN(p2)) {
					return mod.command.message(`${p2} is an invalid parameter.`.clr("FF0202"));
				}

				// Out of bounds (or not a number, like "Infinity") keeps the value you had. It used to switch to
				// other values, e.g. jaunting backwards.
				switch (p1) {
					case "range": {
						const n = parseInt(p2);
						if (!(n >= 0)) {
							mod.command.message(`Range out of bounds (0 or more), still ${mod.settings.range}m.`.clr("FF0202"));
						} else {
							mod.command.message(`Range set to ${mod.settings.range = n}m.`);
						}
						break;
					}
					case "angle": {
						const n = parseFloat(p2);
						if (!(n >= 0.0872665 && n <= 6.28318)) {
							mod.command.message(`Angle out of bounds (0.0872665 to 6.28318), still ${mod.settings.angle}.`.clr("FF0202"));
						} else {
							mod.command.message(`Angle set to ${mod.settings.angle = n}.`);
						}
						break;
					}
					case "distance": {
						const n = parseInt(p2);
						if (!(n >= 100 && n <= 350)) {
							mod.command.message(`Distance out of bounds (100 to 350), still ${mod.settings.distance}.`.clr("FF0202"));
						} else {
							mod.command.message(`Distance set to ${mod.settings.distance = n}.`);
						}
						break;
					}
					case "direction": {
						const n = parseInt(p2);
						if (![-1, 1].includes(n)) {
							mod.command.message(`Direction out of bounds (1 forwards, -1 backwards), still ${mod.settings.direction}.`.clr("FF0202"));
						} else {
							mod.command.message(`Direction set to ${mod.settings.direction = n}.`);
						}
						break;
					}
					case "cooldown": {
						const n = parseInt(p2);
						if (!(n >= COOLDOWN_MIN && n <= COOLDOWN_MAX)) {
							mod.command.message(`Cooldown out of bounds (${COOLDOWN_MIN} to ${COOLDOWN_MAX} ms), still ${mod.settings.cooldown}ms.`.clr("FF0202"));
						} else {
							mod.command.message(`Cooldown set to ${mod.settings.cooldown = n}.`);
						}
						break;
					}
					default:
						return mod.command.message(`${p1} is an invalid parameter.`.clr("FF0202"));
				}
		}
	});

	function load() {
		if (_m.h.length) {
			for (const i of _m.h) {
				mod.unhook(i);
			}
			_m.h.length = 0;
		}
		function hook() {
			_m.h.push(mod.hook(...arguments));
		}

		function update(p1, p2, p3) {
			for (const i in _m.b) {
				if (_m.b[i].gameId === p1) {
					_m.b[i].loc = p3;
					_m.b[i].w = p2;
				}
			}
		}

		hook("S_SPAWN_NPC", 11, { "order": 300, "filter": { "fake": null } }, ({ gameId, loc, w, templateId, visible, villager, bySpawnEvent, bgTeam, relation, owner }) => {
			_m.b = _m.b.filter(e => e.gameId !== gameId);

			if (!visible || villager || bySpawnEvent || bgTeam || [1044, 1045, 1151, 1270, 1709, 1710, 1711, 1712, 5003, 5004, 9996, 9997, 9998, 2041, 2042, 2043, 2100, 4101].includes(templateId)) return;
			// Not mobs: relation 10 is objects (crates, flags, barriers, crafting stations, invisible markers,
			// training dummies, Velika's unnamed objects), and summons of yours or your party's (thralls, turrets).
			if (relation === 10 || (owner && _m.g.some(e => e.gameId === owner))) return;

			_m.b.push({ gameId, loc, w });
			if (mod.settings.debug) {
				mod.log(
					"\nS_SPAWN_NPC:" +
					`\ntemplateId = ${templateId}`
				);
			}
		});

		hook("S_USER_EFFECT", 1, { "order": 300, "filter": { "fake": null } }, ({ target, source }) => {
			if (_m.g.some(e => e.gameId === target) && !_m.b.some(e => e.gameId === source)) {
				_m.b.push({ "gameId": source });
			}
		});

		hook("S_NPC_LOCATION", 3, { "order": 300, "filter": { "fake": null } }, ({ gameId, w, dest }) => {
			if (_m.b.some(e => e.gameId === gameId)) {
				update(gameId, w, dest);

				if (mod.settings.debug) {
					if (_m.p && (_m.a1 = _m.a1 || dest) !== dest && (_m.d = Math.floor(((dest.x - _m.p.loc.x) ** 2 + (dest.y - _m.p.loc.y) ** 2) ** 0.5 / 25)) < 35) {
						mod.send("S_DESPAWN_DROPITEM", 4, { "gameId": _m.u2 });
						mod.send("S_SPAWN_DROPITEM", 9, { "gameId": --_m.u2, "loc": { ...dest, "z": dest.z - 500 }, "item": 98260, "amount": 1, "expiry": 0, "explode": false, "masterwork": false, "enchant": 0, "source": 0, "debug": false, "owners": [{ "id": 0 }] });
					}
				}
			}
		});

		hook("S_ACTION_STAGE", 9, { "order": 300, "filter": { "fake": null } }, ({ gameId, w, loc }) => {
			if (_m.b.some(e => e.gameId === gameId)) {
				update(gameId, w, loc);

				if (mod.settings.debug) {
					if (_m.p && (_m.a2 = _m.a2 || loc) !== loc && (_m.d = Math.floor(((loc.x - _m.p.loc.x) ** 2 + (loc.y - _m.p.loc.y) ** 2) ** 0.5 / 25)) < 35) {
						mod.send("S_DESPAWN_DROPITEM", 4, { "gameId": _m.u2 });
						mod.send("S_SPAWN_DROPITEM", 9, { "gameId": --_m.u2, "loc": { ...loc, "z": loc.z - 500 }, "item": 98260, "amount": 1, "expiry": 0, "explode": false, "masterwork": false, "enchant": 0, "source": 0, "debug": false, "owners": [{ "id": 0 }] });
					}
				}
			}
		});

		hook("S_ACTION_END", 5, { "order": 300, "filter": { "fake": null } }, ({ gameId, w, loc }) => {
			if (_m.b.some(e => e.gameId === gameId)) {
				update(gameId, w, loc);

				if (mod.settings.debug) {
					if (_m.p && (_m.a3 = _m.a3 || loc) !== loc && (_m.d = Math.floor(((loc.x - _m.p.loc.x) ** 2 + (loc.y - _m.p.loc.y) ** 2) ** 0.5 / 25)) < 35) {
						mod.send("S_DESPAWN_DROPITEM", 4, { "gameId": _m.u2 });
						mod.send("S_SPAWN_DROPITEM", 9, { "gameId": --_m.u2, "loc": { ...loc, "z": loc.z - 500 }, "item": 98260, "amount": 1, "expiry": 0, "explode": false, "masterwork": false, "enchant": 0, "source": 0, "debug": false, "owners": [{ "id": 0 }] });
					}
				}
			}
		});

		hook("S_DESPAWN_NPC", 3, { "order": 300, "filter": { "fake": null } }, ({ gameId }) => {
			// (splice inside the loop skipped the entry after each one it removed)
			_m.b = _m.b.filter(e => e.gameId !== gameId);
		});

		hook("C_START_INSTANCE_SKILL", mod.majorPatchVersion >= 114 ? 8 : 7, { "order": -100 }, ({ skill, loc, w, targets }) => {
			if (skill.id !== mod.settings.skill || (!mod.game.me.inOpenWorld && !mod.game.me.inCombat && targets[0])) return;

			Object.assign(skill, { "type": 0, "npc": false, "huntingZoneId": 0, "reserved": 0 });
			mod.send("S_CANNOT_START_SKILL", 4, { skill });

			// Still cooling down from the last jaunt. (A "blink back" was built here but never run, so the first
			// extra press did nothing at all and only the one after it showed this message.)
			if (_m.z) {
				mod.command.message("Wait a moment before using this skill again.".clr("FF0202"));
				return false;
			}

			// The blink is built from your last movement packet, which the game only sends once you move.
			if (!_m.p) {
				mod.command.message("Move a step first, then use jaunt.".clr("FF0202"));
				return false;
			}

			// The nearest mob in front of you (within the angle). Before, the nearest mob anywhere was taken and
			// then checked for the angle, so a mob beside you stopped the jaunt to the one you were facing.
			if (_m.m) {
				for (const i of _m.b) {
					if (i.loc && (_m.d = Math.floor(((i.loc.x - loc.x) ** 2 + (i.loc.y - loc.y) ** 2) ** 0.5 / 25)) < mod.settings.range &&
						angleGap(Math.atan2(i.loc.y - loc.y, i.loc.x - loc.x), w) <= mod.settings.angle) {
						_m.x = _m.x.length ? _m.x[0] < _m.d ? _m.x : [_m.d, i.loc, i.w] : [_m.d, i.loc, i.w];
					}
				}
			}

			let toMob = false;
			if (!_m.x.length || (angleGap(Math.atan2(_m.x[1].y - loc.y, _m.x[1].x - loc.x), w) > mod.settings.angle) || ((_m.m === 1) && (_m.x[0] <= 15) && ((Math.abs(Math.atan2(loc.y - _m.x[1].y, loc.x - _m.x[1].x) - _m.x[2]) >= 3.14159 ? 6.28319 - Math.abs(Math.atan2(loc.y - _m.x[1].y, loc.x - _m.x[1].x) - _m.x[2]) : Math.abs(Math.atan2(loc.y - _m.x[1].y, loc.x - _m.x[1].x) - _m.x[2])) <= 0.174533))) {
				_m.z = { "x": loc.x + mod.settings.direction * (mod.settings.distance * Math.cos(w) * 2), "y": loc.y + mod.settings.direction * (mod.settings.distance * Math.sin(w) * 2), "z": loc.z + 25 };
				_m.w = w;
			} else {
				toMob = true;
				_m.z = { "x": _m.x[1].x + _m.m * (mod.settings.distance * Math.cos(_m.x[2])), "y": _m.x[1].y + _m.m * (mod.settings.distance * Math.sin(_m.x[2])), "z": _m.x[1].z + 25 };
				_m.w = Math.atan2(_m.x[1].y - _m.z.y, _m.x[1].x - _m.z.x);
			}

			// Don't go through walls or into buildings.
			const walls = checkWalls(loc);
			if (!walls) {
				_m.z = _m.w = 0;
				_m.x = [];
				mod.command.message("Something is in the way.".clr("FF0202"));
				return false;
			}
			// Stopped short of a mob jaunt: still face the mob (you could be stopped before it).
			if (walls.shortened && toMob) {
				_m.w = Math.atan2(_m.x[1].y - _m.z.y, _m.x[1].x - _m.z.x);
			}

			if (mod.settings.debug) {
				if (!_m.x.length) {
					mod.command.message(`\n\t${ `${_m.x.length}`.clr("FF1493")}`);
				} else {
					const f1 = (p1) => `${Math.round(p1 * 180 / 3.14159)}°`,
						v1 = angleGap(Math.atan2(_m.x[1].y - loc.y, _m.x[1].x - loc.x), w),	// player angle to mob
						v2 = Math.abs(Math.atan2(loc.y - _m.x[1].y, loc.x - _m.x[1].x) - _m.x[2]),	// mob angle to player
						v3 = v2 >= 3.14159 ? 6.28319 - v2 : v2;	// mob angle adjustment

					mod.log(`\n\n_m.x[0] = ${_m.x[0]}\n_m.x[1] = { x: ${_m.x[1].x}, y: ${_m.x[1].y}, z: ${_m.x[1].z} }\n_m.x[2] = ${_m.x[2]}\n\nloc = { x: ${loc.x}, y: ${loc.y}, z: ${loc.z} }\nw = ${w}\n`);
					mod.command.message(`\n\t${ f1(v1).clr(_m.w === w ? "FF1493" : "FFD700") }\n\t${ f1(v3).clr(_m.w === w ? "FF1493" : "FFD700") }${v2 >= 3.14159 ? `${" (" + "360° - "}${ f1(v2) })` : "" }\n\t${ `${_m.x[0]}m`.clr(_m.w === w ? "FF1493" : "FFD700")}`);
				}

				mod.send("S_SPAWN_DROPITEM", 9, { "gameId": --_m.u1, "loc": { "x": _m.z.x, "y": _m.z.y, "z": _m.z.z - 500 }, "item": 98260, "amount": 1, "expiry": 0, "explode": false, "masterwork": false, "enchant": 0, "source": 0, "debug": false, "owners": [{ "id": 0 }] });
				later(
					(function(p1) {
						return () => mod.send("S_DESPAWN_DROPITEM", 4, { "gameId": p1 });
					}(_m.u1)), mod.settings.cooldown);
			} else {
				later(() => {
					mod.send("C_PLAYER_LOCATION", 5, { ..._m.p, "loc": _m.z, "w": _m.w, "dest": _m.z, "type": 7, "time": _m.p.time - _m.t + Date.now() - 50 });
					mod.send("S_INSTANT_MOVE", 3, { "gameId": mod.game.me.gameId, "loc": _m.z, "w": _m.w });
					// Landing much higher than where you are: lift you a bit more so you don't end up under the ground.
					// Not when the wall check already put you on the floor (you just dropped 4-5 m onto it), and
					// measured from where you are now, not your last movement (from before a loading screen or
					// from your previous character if you haven't moved since).
					later(() => {
						if (!walls.floor && (_m.z.z - loc.z) > 100) {
							mod.send("C_PLAYER_LOCATION", 5, { ..._m.p, "loc": Object.assign(_m.z, { "z": _m.z.z + 100 }), "w": _m.w, "dest": _m.z, "type": 7, "time": _m.p.time - _m.t + Date.now() - 50 });
							mod.send("S_INSTANT_MOVE", 3, { "gameId": mod.game.me.gameId, "loc": _m.z, "w": _m.w });
						}
					}, 100);
				}, 50);
			}
			_m.x = [loc, Date.now()];

			mod.send("S_ABNORMALITY_BEGIN", mod.majorPatchVersion >= 107 ? 5 : 4, { "target": mod.game.me.gameId, "source": mod.game.me.gameId, "id": 2112, "duration": 0, "unk": 0, "stacks": 1, "unk2": 0, "unk3": 0 });
			mod.send("S_ABNORMALITY_BEGIN", mod.majorPatchVersion >= 107 ? 5 : 4, { "target": mod.game.me.gameId, "source": mod.game.me.gameId, "id": 2060, "duration": 0, "unk": 0, "stacks": 1, "unk2": 0, "unk3": 0 });
			later(() => {
				mod.send("S_ABNORMALITY_END", 1, { "target": mod.game.me.gameId, "id": 2112 });
				mod.send("S_ABNORMALITY_END", 1, { "target": mod.game.me.gameId, "id": 2060 });

				_m.z = _m.w = _m.x.length = 0;
			}, mod.settings.cooldown);

			return false;
		});
	}

	mod.hook("C_PLAYER_LOCATION", 5, (event) => {
		_m.p = event;
		_m.t = Date.now();
	});

	mod.hook("S_LOAD_TOPO", 3, { "order": 100 }, ({ zone, loc }) => {
		_m.s = loc;
		_m.zone = zone;
		// Mobs from the area you left get no despawn; without this you could blink to where one used to be.
		_m.b = [];
	});

	let itankTimer = null;
	function stopItank() {
		if (itankTimer) {
			mod.clearTimeout(itankTimer);
			itankTimer = null;
			mod.command.remove(["itank"]);
		}
	}

	mod.hook("S_PARTY_MEMBER_LIST", mod.majorPatchVersion >= 106 ? 9 : 8, ({ members }) => {
		_m.g = members;

		// A Warrior in a party with no Lancer or Brawler gets "itank" for 30 s: blink in front of mobs like a tank.
		// "class" here is already the class number (0 Warrior, 1 Lancer, 10 Brawler), not a templateId,
		// so the old "(class - 10101) % 100" never matched and "itank" never showed up.
		if (_m.i === 0 && !itankTimer && !members.some(e => [1, 10].includes(e.class)) && members.some(e => e.class === 0)) {
			mod.command.add(["itank"], () => {
				_m.m = 1;
				mod.command.message("Tank mode: you now blink in front of mobs.");
			});
			itankTimer = mod.setTimeout(() => {
				itankTimer = null;
				mod.command.remove(["itank"]);
			}, 30000);
		}

		if (mod.settings.debug) {
			mod.log(`S_PARTY_MEMBER_LIST: classes ${members.map(e => e.class).join(", ")}`);
		}
	});

	// One hook for leaving the party (each party list update used to add another one).
	mod.hook("S_LEAVE_PARTY", 1, () => {
		_m.g = [{ "gameId": mod.game.me.gameId }];
		_m.m = _m.i === 0 ? -1 : _m.m;
	});

	// endEffects: also clear the blink effect on your character (not needed when leaving the game).
	function unload(endEffects) {
		if (_m.h.length) {
			for (const i of _m.h) {
				mod.unhook(i);
			}
			_m.h.length = 0;
		}

		// Stop a blink or cooldown that is still running, so it can't fire later or stay stuck.
		const cooling = !!_m.z;
		for (const t of timers) {
			mod.clearTimeout(t);
		}
		timers.clear();
		if (cooling && endEffects && mod.game.isIngame) {
			mod.send("S_ABNORMALITY_END", 1, { "target": mod.game.me.gameId, "id": 2112 });
			mod.send("S_ABNORMALITY_END", 1, { "target": mod.game.me.gameId, "id": 2060 });
		}
		_m.z = _m.w = 0;
		_m.x = [];
		// Mobs are only tracked while the module is on, so the list would be out of date.
		_m.b = [];
	}

	this.destructor = () => {
		mod.game.removeListener("leave_game", onLeaveGame);
		unload(true);
		stopItank();
		mod.command.remove(["jaunt"]);
	};

	// Loaded or reloaded while already in game: S_LOGIN won't come until the next login.
	// The class is needed even when the module is off, so "jaunt on" works later.
	if (mod.game && mod.game.me && mod.game.me.templateId) {
		setCharacter(mod.game.me.templateId);

		if (mod.settings.enable) {
			load();
		}
	}
};
