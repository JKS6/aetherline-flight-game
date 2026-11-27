# Aetherline: Island Flight Trials

A complete, original browser flight challenge built with local JavaScript and Canvas. It has a chase view, a procedural low-poly island chain, three wind gates, an instrument panel, fuel and airframe condition, and a precision runway landing.

## Play

Run `node serve.ts` with Node.js 22.18 or later, then open `http://localhost:8080` in a desktop browser. The game makes no network requests and needs no build step.

- `W` / `S` or `↑` / `↓`: pitch up / down
- `A` / `D` or `←` / `→`: bank left / right
- `Shift` / `Ctrl`: increase / reduce engine power
- Mouse: click and drag to steer
- `P`: pause
- `Enter`: launch or fly again

Clear the three gates with enough speed and at the right altitude, then reduce power, descend, line up with the runway and land gently. A clean gate awards points and a small fuel bonus; a missed gate damages the airframe.

The screenshots in `screenshots/` are direct Chrome renders of the running game.
