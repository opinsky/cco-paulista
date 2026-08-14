# CCO Paulista

An economic dispatching simulator for the São Paulo metropolitan rail network —
the 6 Metrô lines and the 7 CPTM/ViaMobilidade lines, 173 stations, real names
and real line colours. You run the Centro de Controle Operacional: you decide how
many trains circulate on each line, how many cars they carry, what hours they
run, and what the fare is. The railway pushes back with weather, football
crowds, equipment failures and a union.

**▶ Play it: https://opinsky.github.io/cco-paulista/**

Runs in the browser. Node serves the files locally; there is no build step and no
dependencies, which is why the whole thing deploys to GitHub Pages as a straight
copy of `public/`.

```bash
npm start          # http://localhost:5173
```

---

## What is actually simulated

**Individual passengers.** Every rider is an agent with its own origin,
destination, route and patience. It queues on a specific platform in a specific
direction, boards when there is room, rides, gets off to change lines, and either
completes its trip or gives up. Transfers are real: someone going from Guaianases
to Faria Lima rides Linha 11-Coral, changes at Brás, and changes again at
República. Passengers are never drawn — they surface as platform crowds, train
load colours and money.

Each agent stands for a number of real people drawn around a configurable mean
(20 by default, in the *Tarifas* tab) — its own headcount, not the same figure
for everybody. The mean is exact, so every total stays unbiased and the
calibration is untouched, but a platform count is a sum of differing group sizes
rather than a multiple of twenty. With one fixed weight the numbers could only
ever land on multiples of twenty and moved in visible jumps of twenty; they
looked quantised because they were. Each platform queue carries a running total
of the people standing in it, kept up to date as agents join and leave, so the
per-direction figures in a station's tooltip, the platform total and the
topbar's *em viagem* are all the exact headcount rather than a count of agents
multiplied by the mean. At 180× and 600× the sampling loosens automatically so the clock
keeps up. A weekday peaks at roughly 30 000 live agents ≈ 600 000 people inside
the system.

**Routing.** Nodes are (station, line) pairs, so an interchange costs a walk, a
wait and a genuine transfer penalty. Two pairs of differently-named stations are
one complex on the ground and are joined by a foot link inside the paid area:
Paulista (Linha 4-Amarela) and Consolação (Linha 2-Verde), connected by an
underground passage with moving walkways, and Luz and Júlio Prestes. The
transfer is free — the interchange surcharge only applies between metro and
CPTM — and the passage is drawn on the map as a dashed connector, because
otherwise a perfectly good interchange looks like two unrelated stations sitting
near each other. One backwards Dijkstra per destination
station gives every agent an O(1) "what do I do next" lookup at every station it
touches. Blocking a segment or standing a line down rebuilds the tables, and
passengers immediately re-plan around the damage. Agents also read the platform
in front of them: a long queue raises the cost of that line and pushes some
riders onto an alternative.

**Trains.** Movement, dwell and boarding are physical. Dwell grows with passenger
flow, which is what makes an overloaded line bunch instead of degrading
gracefully. Block signalling enforces a minimum separation at each platform
(63 s metro, 102 s CPTM), so trains queue behind each other rather than passing
through one another — and so a line's throughput is capped no matter how many
trains you throw at it.

It applies on the way out of a station as well as on the way in. A section holds
only so many trains at that separation, and a train keeps its platform until
there is room in the section ahead — so a queue for a congested station backs up
*through* the stations behind it, with trains standing at platforms waiting their
turn. Enforcing it only on arrival let every train leave on time and then
squeezed the whole queue into one section nose to tail, which looked like a
pile-up rather than a queue. Light headway regulation holds a train that is running
tight on the one ahead.

**Platforms and termini.** A platform holds one train per direction; a terminus
holds two, which is what real terminal layouts provide and what the timetable
needs — turning a train takes 3.5 min against a headway of about 2.2, so a single
terminal road could not absorb the service. A train that finds its platform
occupied stands off short of it and waits, and further arrivals queue behind
that, spaced along the approach rather than stacked on one spot. At a terminus a
train keeps the road it berthed on until it pulls out: the flip of direction on
arrival is a change of role, not of position, so an arriving train and one
already turned and waiting to leave stand on different tracks.

**Signalling.** A line can be resignalled once, to moving-block CBTC with
automatic turnback, for about R$ 6 M per route-kilometre — R$ 105 M on Linha 3,
R$ 84 M on Linha 2. It cuts both the minimum separation at a platform and the
time to reverse a train at a terminus by a fifth, and it needs both: cutting only
the separation would achieve almost nothing, because on the busy lines the
terminus binds first. Two terminal roads at three and a half minutes to turn a
train cap Linha 3 near a two-minute headway long before 63-second block
signalling does, which is why it already runs with trains queued outside its
terminals.

The gain is a ceiling, not an instant headway. Measured over the 07:00–09:30 peak
on Linha 3, resignalling alone carried 3.2% more passengers, cut the platform
wait from 18.0 to 13.9 min and left a third fewer trains standing in the queue
for the terminal. Adding six trains on top of that carries more still and leaves
10% fewer people behind, but pushes the wait back up — so the two levers trade
against each other rather than stacking, like everything else here.

**Frota vs. meta de trens em circulação.** Two different decisions, on purpose.
*Frota* is how many composições you lease for that line — the physical stock you
own. You are charged leasing on every one of them, every day, whether it turns a
wheel or not. The *meta de trens em circulação* is how many of that fleet you
programme into service: it sets the interval (cycle ÷ trains) and it is what generates traction
energy, maintenance and crew, all of which are charged per car-km and per
train-hour and so only accrue on trains that run. The difference between the two
is stock sitting in the yard, costing lease and carrying nobody — which is why
the fleet stepper and the trains slider pull in opposite directions, and why the
slider cannot exceed the fleet.

The slider carries both numbers at once: the **ball is the target** you have
asked for and the **filled bar is the service actually out on the line**. It is a
target, not a switch — moving it does not change the line that instant, because
one train leaves the yard, or comes off service, per headway. So after a raise
the bar sits short of the ball and creeps up to it; after a cut it overshoots the
ball and falls back. The fill turns amber while the two disagree and returns to
the line's own colour when the yard has caught up, and the figure beside it reads
`31/50` — out, of asked for. Cutting the target picks whichever
train is closest to its own yard, so it runs only a few stops empty instead of
half a lap, and the next one chosen is further away — which is why the service
thins out gradually and roughly every other train at a terminus simply turns and
carries on. Raising the target again reinstates a train that was on its way home
before it pulls a fresh one out, and clicking a stabled train in its yard raises
the target by one, so the slider always says what you have asked for. Trains
already coming off service are excluded from the count, or the cut would stop
early and each arrival at the yard would pull another train out behind it.

Each line card carries a badge saying which of the two networks the line belongs
to — **M** for the metro, **C** for the suburban CPTM — because the operator name
beside it does not answer that: ViaMobilidade runs Linhas 4 and 5 as metro and
Linhas 8 and 9 as suburban rail. The badge keys off the rolling stock, with the
monorail counting as metro, and appears again in the station card's list of lines
calling there. They are plain lettered badges rather than the operators' real
marks.

Only that slider is on the face of a line card, with the headway it
produces written next to it, because it is the one you touch daily. The fleet,
the car count, the service hours and the signalling fold away behind *Frota,
horários e sinalização* — they are set once and then left, and thirteen cards of
six controls each was a wall.

**Rolling stock and the yards.** Trains are physical objects with a fixed count.
They are not conjured onto the line at opening and do not evaporate at closing:
each line stables its stock in a yard, and `depot.held + trains on the line`
always equals the fleet you own. A train you hand back to the lessor has to be
standing in the yard first.

The yards are the real ones where they are documented — Jabaquara (L1),
Tamanduateí (L2), Itaquera (L3), Vila Sônia (L4), Capão Redondo (L5), Oratório
(L15), Presidente Altino (L8 and L9, which share it), the north yard at
Francisco Morato (L7) and the yard alongside Calmon Viana (L11 and L12, likewise
shared). Two are placements rather than citations: Linha 10 stables at its Rio
Grande da Serra end and Linha 13 at Engenheiro Goulart, where it meets Linha 12.
Only one yard per line is modelled, so Linha 3 uses Itaquera rather than also
Belém.

A yard is a lead, a throat and a fan of stabling roads, and a train is always
standing on one of them or shunting between one and the platform — a move that
takes about two minutes and is drawn as it happens. `slots` holds the trains on
a road and `moving` the ones in the throat, so `slots + moving + trains on the
line` is the fleet at every instant.

Pull-out begins a full round trip before the first passenger train and releases
one train at a time **at the service headway**, not as fast as the yard throat
could manage. That matters: a yard sits at one point on the line, so trains
released back to back leave in a convoy and stay in one — the model regulates
trains that are running too close but has no way to fill a gap, so a bad initial
spacing survives the whole day. Releasing at headway spacing takes exactly one
cycle by definition, the last train out leaving as the first comes back, which is
why Linha 7 starts pulling out at about 01:51 and Linha 15 not until 04:09.
Stock out before opening runs empty into position, and after the last train each
train runs to its own yard and is put away there.

This costs 3.8% more car-km a day than the old arrangement, where trains appeared
already in position for free, and that shows up as roughly
R$ 0.2 M/day of extra energy, crew and maintenance. It is a real cost of running
a railway and the model now pays it. Day zero is the exception: you inherit a
service already running, so the fleet is handed over in place rather than making
you watch an hour of pull-out, and day zero's result is correspondingly better
than the days that follow.

**Demand.** A gravity model over per-station residence and employment weights,
shaped by network travel time, time of day, day of week, holidays, weather, fare
elasticity (−0.32) and how much riders currently trust the system. Morning flows
run home→work, evening flows reverse, and off-peak is mixed.

**Weather.** Wet season roughly October–March with convective late-afternoon
storms; drier winters with cold fronts. Rain pushes people off buses and
motorbikes onto rail (demand up) while slowing the railway down (supply down) and
multiplying the failure rate. Storms flood the low-lying stretches — the Tietê
and Pinheiros floodplains, the Linha 10 corridor.

**Events.** Football at the Neo Química Arena, Allianz Parque, MorumBIS and
Canindé, with attendance and rail share; concerts at Anhembi; race weekends at
Interlagos. Each dumps tens of thousands of people through two or three stations
in a ninety-minute window before, and all at once afterwards.

**Dispatching.** Clicking a train tags it with a data block, in the manner of a
radar screen: a small window riding beside the train on a leader line, carrying
its number, load, cars, the gap to the train in front, where it is heading, and a
line of status when there is any. It follows the train rather than sitting in a
panel, so the identity, the load and the dot are in one place instead of needing
to be matched up across the screen. It flips to the other side near an edge. The levers are on the line card and in the yard —
**reserva** calls a spare out for ninety minutes on a crew callout fee, and
clicking a stabled train adds it to the service permanently.

**Bunching.** Two trains running nose to tail carry what one could and leave a
hole behind them, and that hole is where the platform crowd comes from. Any pair
closer together than 45% of the line's headway is flagged: a breathing red ring
on both trains, a status on the line card, and an entry in the alert strip at
the bottom right. Trains on layover at a terminus and lines stopped by an
incident are excluded — those stack up by definition.

A line whose bunched pairs exceed a third of its adjacencies is reported as
*saturada* rather than as a set of individual bunches, because the two want
opposite responses. Note that the railway already regulates its own headways:
`handleStop` lengthens the dwell of any train departing less than 0.62 of a
headway behind the one in front, at every stop. Holding trains on top of that is
additional dwell and costs throughput — measured over the 08:00 peak on Linha 3
it raised the average bunch count from 2.9 to 3.8 and left more passengers
behind. What a bunched line actually responds to is capacity: five reserves on
Linha 9 over the same peak carried 10% more passengers and cut the platform wait
from 15.9 to 14.6 minutes, for about R$ 177 mil. That is why the alert offers a
reserve and not a hold.

**Incidents are off by default.** Matches, shows, breakdowns and the union are
behind a switch at the top of the *Eventos* tab. The engine is what is under the
microscope, and a signal failure in the middle of a run makes it much harder to
see what the engine is doing. The calendar still turns underneath — dates,
holidays and weather are facts about the day rather than incidents.

**Incidents.** Signal failures, broken-down trains, door faults, power loss,
trespassers, medical emergencies and flooding. Each one stops the clock and asks
for a dispatch decision, with a cheap slow option and an expensive fast one. If
you do not answer within thirty seconds, standard procedure is applied for you.

**Labour.** Inflation erodes real wages every day you do nothing, and union
tension climbs — faster if you also run the fleet flat out. Past a threshold the
union gives a few days' notice of a partial or total stoppage. You can settle in
full, counter at 50 %, or refuse. A total strike costs a day of revenue and
craters satisfaction.

**The P&L.** Revenue is farebox + non-fare (retail, advertising, naming rights) +
public subsidy per passenger. Costs are traction energy and maintenance per
car-km, crew per train-hour, station operations, rolling-stock leasing, overhead,
and regulator fines when too many passengers are left behind or punctuality slips
below contract. Daily and monthly closes, 60-day cash and ridership charts.

## Two ways to start

**Modo tutorial** hands you Linha 1-Azul on its own — the rest of the network is
drawn as faint ghosts — and you earn the other twelve lines by clearing five
objectives, each of which introduces one mechanic: headway, then transfers, then
the P&L, then service quality. Demand scales with how much network is actually
open (one line serves about 6% of the region's latent rail demand, six metro
lines about a third), so a single line is never handed the whole city. You cannot
go bankrupt while the tutorial is still teaching.

**Rede completa** gives you all thirteen lines from day one, losing money.

## Playing it

| | |
|---|---|
| `espaço` | pause / resume |
| `1`–`6` | 1× · 5× · 20× · 60× · 180× · 600× |
| `F` / `A` | frame the centre / the whole network |
| `+` / `−` | zoom in / out (also the on-screen buttons) |
| drag, wheel | pan, zoom — in as far as a single platform, out to the whole region |
| click a train | tag it with a data block |
| `esc` | drop the tag |

At 60× a simulated day takes about 24 minutes. Click a line card or a legend chip
to isolate that line on the map; click a station for its platform detail.

The clock starts when the network opens rather than at a fixed hour — 05:00 for
the full network, 04:40 in tutorial mode, when Linha 1-Azul rolls out — so the
first thing you see is a railway that is running. Later days roll through
midnight normally, and each line still opens and closes on its own timetable.

### Reading the map

Three overlays, toggled above the map:

Both platform overlays are carried by the **station's name** rather than by
anything drawn around its marker. The halo that used to swell around each
station was built for a circular marker; the marker is a bar now, and a growing
disc around it read as a leftover from an older map.

- **espera** — the name turns amber once the queue there has been waiting 4–10
  minutes and red beyond that, on the same three-state scale as before,
  validated for deuteranopia and normal-vision separation. It is gated on there
  being a real crowd, so one stale passenger on an empty platform does not shout.
- **lotação** — the name brightens toward white as the platform fills, from a
  couple of hundred people to a few thousand.

Together they separate two things worth telling apart: brightness says how many
people are standing there, hue says how long they have been standing. At the
morning peak Luz goes white and stays white — packed, but moving — while Santo
Amaro and República go red, packed and stalled.
- **carga dos trens** — a chip on each train with its occupancy. Off by default.
  It appears when you zoom in, or at any workable zoom once you focus a single
  line; fullest trains claim the space first and overlapping chips are dropped,
  so what survives is where the crush actually is.

Every line is drawn as double track — two rails, one per direction, with
right-hand running, so direction 0 keeps to the right of the centreline and the
return runs on the other side. Trains ride their own rail for the whole of the
run, which means every train on a given rail is travelling the same way and you
can read the direction of traffic without waiting to see which way a dot moves.
Where two lines share a right-of-way the corridor is 2n rails wide, each line's
pair kept together; a line running a shared corridor against the corridor's own
order has its offsets mirrored so the two never draw on top of each other.

Stations are single bars laid across the track with rounded ends, not dots beside
it — one mark per station, covering every line that calls there, and every one of
them the same width. A bar's axis follows the widest separation between the rails
it has to span and it is long enough to reach the furthest of them, so an
ordinary stop becomes a tick square across its two rails, a shared right-of-way
like Paraíso a longer bar across all four, and an interchange a bar spanning the
junction. Never a blob.

A stop on one line takes that line's colour. A station where several meet is
divided along its length between them, with the boundaries cut on the diagonal:
Sé is half Linha 1's blue and half Linha 3's red, República half yellow and half
red, Luz split four ways. Since the width is fixed everywhere, length is what
says an interchange is an interchange — those bars are drawn half again as long.

Station bars are drawn **under** the trains. A bar wide enough to cross the track
is also wide enough to swallow a train standing at the platform, and a train that
disappears every time it stops is worse than a mark you occasionally have to look
for — the more so now that aiming at a station is done on its name, so the bar no
longer has to win the pointer either.

A train's fill still says how full it is; a collar says what it is doing. Running
trains are a bare dot. A train berthed at a platform wears a pale collar, so a
stop reads as a stop rather than as a dot that happens to be near a station.
Stock standing in a yard is grey with its line's colour as a rim — it is carrying
nobody, so a load colour would be a lie. Those three are keyed in the legend.

Hovering a station's **name** gives the platform in detail: how many people are waiting on
each line **in each direction**, labelled by where they are heading, plus the
current wait, the worst queue, boardings, alightings, people who have given up
today, and network satisfaction. The name is the target rather than the bar
itself: the bar is narrow and has trains standing on and beside it, so aiming at
it meant fighting the trains for the pointer. A station whose name is crowded out
at low zoom is not hoverable until you zoom in far enough to draw it.

The yards are drawn where they are: a lead off the station into a throat and a
fan of stabling roads, running past the buffer stop at a terminus like Jabaquara
and off to the side at a mid-line yard like Tamanduateí. Trains stand on those
roads as dots the same size as a train in traffic — it is the same train — but in
a cold grey rather than a load colour, with the line's colour as a rim, because
they are carrying nobody. **Clicking one orders it out of the yard**: if the
programme is still short of trains it simply goes out early at no extra cost,
and if the roster is already met it goes out as a reserve on the same terms as
the Reserva button. They shunt visibly along the track they would really use — down the lead,
through the throat, then up their own road to their stand —
a pull-out is a train moving out of the yard and onto the line, a pull-in the
same in reverse, each taking about two minutes. A chip beside the station carries
how many are inside; where two lines share a yard the chips stack, each outlined
in its own line's colour.

The topbar carries passengers carried, satisfaction, average wait and how many
people are waiting network-wide, each under a sparkline of the last eight
simulated hours — the level answers "where am I", the shape answers "which way is
this going", which is the question a dispatcher actually acts on. Satisfaction is
scaled to a window around its own range, because it moves a couple of points over
a day and a rigid 0–100 axis would flatten every one of those moves. The
**Finanças** tab breaks satisfaction down into the five things riders deduct
points for, ranked, so it doubles as a to-do list.

Note that two different waits are reported on purpose. The topbar's *espera
média* is the average wait of everyone who **boarded** today — a flow measure,
and the KPI. The map, station cards and line cards show how long the people
**currently standing** have been there — a stock measure, dominated at peak by
those a full train has already passed by. On a saturated network the second is
several times the first, and the gap between them is the left-behind problem.

The default configuration loses about **R$ 4,8 M a day** — deliberately. It is
runnable at a surplus, and the levers trade off against each other rather than
stacking:

| | result/day | satisfaction |
|---|---|---|
| do nothing | −R$ 4.8 M | 73 |
| cut weekend service | −R$ 2.6 M | 70 |
| + fare R$ 6.60 | +R$ 0.3 M | 67 |
| + fare R$ 7.50 | +R$ 2.0 M | 66 |
| + fleet down to 78 % | +R$ 2.2 M | **59** |
| + full fleet instead | +R$ 0.9 M | 68 |
| + an extra car per train | +R$ 1.4 M | 65 |

Only the first row has been re-measured since the yards and the platform rules
were added; the rest date from before and are each roughly R$ 0.2 M/day worse.
Over seven days the two changes together moved ridership from 5.21 M to 5.22 M a
day and the average wait from 6.49 down to 5.86 min — the platform discipline
more than paying for the empty positioning runs, because trains no longer ride
through one another into an occupied berth.

Squeezing the fare drives riders away; squeezing the fleet drives waits up,
crowding up and fines up. There is no dominant strategy. You lose if cash falls
below −R$ 400 M or satisfaction collapses below 12.

## Layout

```
server.js                  zero-dependency static server
public/
  index.html  styles.css
  js/
    data/network.js        lines, stations, coordinates, colours, venues, yards
    core/rng.js            seeded PRNG (mulberry32)
    core/routing.js        (station, line) graph + per-destination Dijkstra
    sim/state.js           the single mutable game state
    sim/demand.js          gravity model, time-of-day profiles, spawning
    sim/passengers.js      agent pool, platform queues, transfer decisions
    sim/trains.js          movement, dwell, boarding, block signalling
    sim/dispatch.js        holds, short-turns, reserves, bunching detection
    sim/weather.js         seasonal weather generation
    sim/events.js          matches, shows, holidays, incidents, the union
    sim/economy.js         P&L, fines, satisfaction
    sim/tutorial.js        staged objectives and line unlocking
    sim/engine.js          the clock
    ui/                    canvas map, dock panels, charts, formatting
tools/
  headless.js              run the model with no browser  (npm run headless)
  scenario.js              play it as a competent operator would
```

The simulation layer (`data/`, `core/`, `sim/`) has no DOM dependency, which is
what lets `tools/headless.js` run it directly:

```bash
node tools/headless.js 7 --diag     # a week, with per-line diagnostics
node tools/scenario.js 60           # 60 days under active management
```

A week of full-fidelity simulation takes about five seconds.

## Notes on accuracy

Station names, line colours, operators, station counts, interchanges and — with
the two exceptions noted above — yard locations follow the real network. Names
are as of 2026: Paulista is *Paulista*, having carried the suffix
"Pernambucanas" under a naming-rights deal from April 2023 until that contract
was wound up early in the first half of 2026. It and Consolação keep their
separate names because they front different cross streets and one name for both
would make them harder to find, which is the reason the real network gives. Coordinates are approximations of the real geography — close
enough that the map reads correctly, not survey data. Line 17-Ouro is not
included. Ridership is calibrated to roughly 6.2 M trips on a normal weekday
(Metrô ≈ 4.0 M, CPTM ≈ 2.2 M); fleet sizes, car capacities and commercial speeds
are in the right range rather than exact. The cost model is plausible rather than
audited — it is tuned so that the default configuration sits close to the real
thing: a railway that does not cover its costs from the farebox alone.

The interface is in Portuguese, as the network is.
