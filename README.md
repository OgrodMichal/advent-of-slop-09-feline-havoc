# Feline Havoc

Day 9 of [Advent of AI Slop](https://advent-of-slop.quesma.com/day/9/): *you're the cat; knock as many ornaments
off the tree as you can before the humans come home.*

Play it: https://ogrodmichal.github.io/advent-of-slop-09-feline-havoc/

A 3D physics game. The whole level is one Christmas tree, and the cat, Sisi, a calico, is a platformer cat: it runs, jumps, jumps once
more in the air, and when a jump brings it up beside the edge of a bough it catches the edge and hauls itself on top. The boughs are solid. The star on top ends the game; the clock ends it sooner.

## Controls

| Keys | What they do |
| --- | --- |
| `W` `A` `S` `D` or arrows | Run: towards the trunk, away from it, and around the tree |
| `Space` | Jump: tap for a hop, hold for a high one, press again in the air for a second jump |
| `E` | Cut the string of the nearest ornament hanging from the bough you stand on |
| `X` | Snap the yarn line, if it is holding you back |
| `M` | Sound on or off |

On a touch screen there is a stick and a jump button.

## The way up

The tree stands in a corner of the room, and, as on every tree in a corner, all the ornaments are on the side
people see. The route is laid out by hand on that side. The dark boughs at the back are bare, and the
further round they are, the steeper, narrower and slipperier they get and the sooner claws let go of them. Every fourth level is a wide landing, and
from each landing there are three ways to the next:

- **Left**: three broad boughs with green lights. Nothing nasty.
- **Right**: the same three steps, but icy or wired with faulty lights, with a big bauble swinging past, and
  carrying most of the ornaments and the better powerups.
- **Straight up**: one dry brown bough half way. Two big leaps, and it snaps if you stay on it.

## What is on the tree

- **Ornaments**: baubles (10), big baubles (25) and bells (50). Run or jump into one to bat it off. It scores
  when it shatters, and smashing several in a row builds a combo up to ×5. What comes down after the star is a
  show and does not score.
- **Traps**: dry boughs that snap under you, icy boughs that slide you off, boughs with lights that zap when
  they blink red, and big red baubles that swing along the edge of the tree.
- **Ways to survive a fall**: the second jump, any bough edge you pass,
  garlands that catch you, a yarn line from the last ball of yarn: hang below it and hold up to pull yourself back up it, angel wings that open by
  themselves, and jack-in-the-box springs on the floor.
- **Powerups**, more of them the higher you go: catnip (faster, higher jumps), fish (a longer strength bar for good),
  pine sap (sticky paws: no slipping, no snapping), wings and yarn.

## The fire

Once four in ten ornaments are smashed, or as soon as the cat pushes it, the glass of water on the side table goes over the socket
strip of the fairy lights. The bottom of the tree catches fire, a fire engine's lights flash in the window,
the clock turns orange and runs half as fast again, then faster the higher the flames get (up to three
times), and the carol panics. The fire engine's horn plays two notes
of the carol's current chord, on its beat. Flames make the cat jump up the tree hissing and leave it a little sootier each time, and pop every ornament they reach (those count as
destroyed but give no points). Boughs that stay in the fire turn brown, then black with glowing embers. As the clock runs out the fire climbs after the cat
and reaches the star as the time ends, chasing a cat with burnt paws all the way up. Once the star is down the
flames race to the top of the tree.

## The endings

When the clock runs out, or a few seconds after the star comes down, the door opens and the humans walk in on
whatever is left. Or the cat can skip all of it: lying still in its bed on the
right for a few seconds ends the evening there (The Good Cat, Asleep at the Scene, or This Is Fine if the tree
is burning). The other five endings: Caught Red-Pawed (no star, no fire), Caught, and on Fire (no star,
fire), The Clean Getaway (star, no fire, so fewer than four in ten ornaments), Scorched Earth (star and fire) and
Total Havoc (star, fire, and every ornament destroyed before the star comes down). If the tree is burning, the fire brigade's hose comes in through the window and puts it out.

## Sources

No pictures, models or sound files: the tree, the cat and the ornaments are built from primitive shapes in code,
and the sounds are synthesised with the Web Audio API.

- Music: "Silent Night" (Franz Xaver Gruber, 1818, public domain), written out as notes in `src/audio.ts` and
  played by oscillators. It starts as a lullaby and gets faster, louder and more out of tune with every ornament
  smashed.

- [three.js](https://threejs.org/) draws it.
- [Rapier](https://rapier.rs/) (`@dimforge/rapier3d-compat`) does the physics.

## How it was made

- Model: Claude Fable 5.2 (`claude-fable-5-2`).
- Agent: Claude Code, in one session: the setup of the day, then the game from a four-sentence brief and some thirty rounds of
  feedback, tested by the agent in a browser pane with scripted key presses and a bot that follows each route.
- Tokens: not recorded.

## Commands

```sh
pnpm install
pnpm dev      # http://localhost:5173/
pnpm build    # typecheck and build to dist/
```
