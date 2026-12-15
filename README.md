# jaunt

Teleport jaunt like Mystic/Sorcerer teleport, activate using **Personalized Greeting**.

You can also set the activation of the jaunt to **Angler's Greeting** by changing `skill` in the config to **61905100**.

## Commands

Toolbox(/8) | Command description
--- | ---
**jaunt on** | Module enable.
**jaunt off** | Module disable.
**jaunt debug** | Enable debug mode.
**jaunt unstuck** | Unstuck your character.
**jaunt range [n]** | Set teleport range.
**jaunt angle [n]** | Set teleport angle.
**jaunt distance [n]** | Set teleport distance.
**jaunt direction [n]** | Set teleport direction.
**jaunt cooldown [n]** | Set jaunt skill cooldown (500 to 60000 ms).
**jaunt walls** | Turn the wall check on/off (on by default).
**itank** | Warrior only: for 30 s after you join a party with no Lancer or Brawler, makes you blink in front of mobs like a tank (until you leave the party).

## Wall check

On your own server, jaunt can stop you before walls, houses and other things you can't walk into, instead of putting you inside them. It also puts you on the floor where you land. Steps up higher than about 1.6 m count as walls; ledges you can still drop off. If there's less than about 2 m of room, jaunt doesn't move you.

It reads the server's own ground map, so it needs the server files on the same PC. Put the path of the server folder (the one with `Topology` and `Executable\Bin\Datasheet\AreaList.xml`) in a `server-path.txt` file next to `index.js`, or in the `serverPath` setting. Without them jaunt works as before, and says so once after you log in (the first time you jaunt).

This version was forked from the original module. Credits go to [hsdn/jaunt](https://github.com/hsdn/jaunt).
