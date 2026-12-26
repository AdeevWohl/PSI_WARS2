# Card changes, v0.5 rebalance

Strengths are written Cyber/Psionic/Physical. Costs: G Digital Splicing, B Neurogenesis, R Bio-Acceleration, P Material Animation.

## Balance before and after

Goal: no starter deck beats another more than 60/40. Real counters should come from decks built for it, not from the base archetypes.

Win rate of the first deck, computer players on normal (about 700 games per pairing in rounds 1 and 2, 400 to 1,100 in round 3, so give or take 2 points). In round 3 the computer also plans wide attacks better, so its column is not measured with quite the same player. The fifth column is with 20 Lab HP, no attacks on turn 1 and an extra card for the player who goes second (800 games per pairing, 3,800 for Control against Mixed; give or take 3 points). The sixth adds the new mutation keywords and one card swapped in Mixed (800 games per pairing, 3,000 for Control against Industrial). The last adds battle damage, permanent Resource Fortification and the rest of round 5 (700 games per pairing, 2,700 for those of Control):

| Pairing | After round 1 | After round 2 | After round 3 | 20 Lab HP | New mutations | Battle damage | Afflictions and Forge | Fewer cures |
|---|---|---|---|---|---|---|---|---|
| Control against Industrial | 67% | 54% | 52% | 56% | 57% | 54% | 56% | 57% |
| Control against Swarm | 27% | 45% | 42% | 44% | 45% | 43% | 46% | 48% |
| Control against Evolution | 45% | 59% | 54% | 53% | 58% | 51% | 52% | 50% |
| Control against Mixed | 62% | 57% | 59% | 60% | 54% | 57% | 58% | 57% |
| Industrial against Swarm | 47% | 54% | 47% | 51% | 52% | 49% | 53% | 54% |
| Industrial against Evolution | 57% | 50% | 51% | 48% | 49% | 53% | 57% | 55% |
| Industrial against Mixed | 50% | 54% | 54% | 55% | 46% | 50% | 52% | 52% |
| Swarm against Evolution | 31% | 47% | 51% | 47% | 46% | 46% | 43% | 47% |
| Swarm against Mixed | 39% | 48% | 55% | 52% | 44% | 51% | 49% | 57% |
| Evolution against Mixed | 53% | 47% | 48% | 47% | 46% | 44% | 49% | 48% |

- Going first wins about 53% (59% before the first-turn rules).
- These are computer players. People will find combinations they miss, so treat the numbers as a starting point.
- To measure again: `npx tsx tools/sim/arena.ts --games 700`. To measure skill against deck choice: `npx tsx tools/sim/skill.ts --levels search:normal --games 40`

## Round 3: limits removed

Rule of thumb: a payoff the player has to build towards has no maximum. Limits stay on things that repeat for free: drawing cards, free units, removal. The counter to a big attack is planning ahead, by killing the small units before it comes.

| Card | Was | Now |
|---|---|---|
| Trangarey Scythe | +1 Physical for every two other attackers, maximum +3 | +1 for each other attacker, no maximum |
| Hive Regent | Three attacking Creatures: up to two of them get +1 Physical | Three attacking Creatures: each of them gets +1 Physical |
| Carrion Sprinter | +1 per Creature destroyed, maximum +2 each turn | No maximum |
| Apex Aberration | +1 permanent Physical per other mutated Creature, maximum +3 | No maximum |
| Spore Larva | Each unit can gain only +1 from Larvae per turn | Any number of Larvae can feed the same Creature |
| Fabricator Drone | Next Equipment costs 1 P less, never below 1 | Costs 1 light less of any colour, and can be free. Burns are still paid |

To pay for it, the bodies are smaller:

| Card | Was | Now | Why |
|---|---|---|---|
| Trangarey Scythe | 0/1/2 | 0/1/1 | Weaker alone, the same as before with one or two others beside it, and stronger from three on |
| Carrion Sprinter | 0/1/3 | 0/2/1 | It now earns its strength from the dead |
| Hive Regent | 0/2/3 | 0/2/2 | Strengthening the whole swarm is worth far more than her own fight |
| Countermeasure Array | 2/0/2 | 1/0/2 | Robot Control now plays three (see below), and they made it too strong against other machines |
| Morphic Adept | 0/2/1 | 0/1/2 | Same total. Evolution holds up better against machines, where Psionic does nothing |

Robot Control plays a third Countermeasure Array instead of its second Signal Jam: it is the deck that wide attacks hurt most.

The computer players now count these bonuses when they choose attackers. Before this they did not, which hid how strong Creature Swarm was: planning alone was worth about 8 points of win rate, with the old cards.

## Round 4: every mutation has its own word

"Whenever it survives" was one trigger for everything, and a few Creatures ran away with it (+5 and more). Now each Creature grows in the way its story suggests, and most of the ways slow themselves down.

| Word | When | Gain | Card |
|---|---|---|---|
| Awaken | It was Disoriented and survived | +1 Psionic | Morphic Adept |
| Harden | Neither side was destroyed | +1 Physical | Chitin Weaver |
| Hatch 2 | It has survived 2 blocked battles | +2 Psionic and +2 Physical, once | Psi Hatchling (was +1/+1 after one battle) |
| Inherit | It is destroyed | Another Creature gets its growth | Chitin Weaver, Marrow Parasite |
| Fade | It attacked, was blocked and survived | Units with Physical 1 or less, then 2, then 3, can't block it | Shadow Assassin |

- Awaken slows itself: more Psionic means it is Disoriented less often. It does almost nothing against Robots, which have no Psionic.
- Harden slows itself: more Physical means somebody usually dies. It works against Robots.
- Fade slows itself: what cannot be blocked stops learning. It reached 3 in about 1 game out of 100. At Fade 3 only the two Robot decks have a unit that stops it alone; the others need a Stack, Equipment, growth or a Power.
- Morphic Adept can give up its own Psionic before the dice to win with its body. If that leaves it Disoriented and alive, it awakens.
- No strengths or costs changed. Mixed Integration plays a second Scrap Hulk instead of Emergency Separation, which the computer used in 1 game out of 100: without that, Control beat it 63% of the time.

How often, per copy played (computer players on normal, Evolution against the other four decks): Harden 0.8, Awaken 0.5, hatched 0.25, Fade 0.4, Inherit 0.08.

## Round 5: battle damage

A unit that wins a fight now pays for it: it keeps only the difference between the two Physical totals until the end of the turn, and a tie destroys both. A unit that Disoriented its enemy takes nothing. This makes winning the mind battle worth something even when the body would have won anyway, lets small units wear down a big one, and gives Powers a wounded target.

What it does to a game (computer players): 3.7 winners are hurt per game, 0.7 ties destroy both, and the length stays at 13 turns.

| Card | Before | Now | Why |
|---|---|---|---|
| Psi Hatchling | B1, 0/2/1 | B1 R1, 0/2/2 | Hatch 2 needs two survived fights. As a 1-drop it was either dead or too good. Swarm Caller and Brood Carrier can no longer fetch it |
| Chitin Weaver | 0/1/2 | 0/1/3 | Harden needs both sides to live, which now happens about half as often |
| Grid Marshal | 2/0/2 | 2/0/3 | The weakest card of all. Control had fallen to 36% against Swarm |
| Assembly Wisp | 0/0/1 | 0/0/2 | Industrial was the weakest deck, and lost 57% to 60% of its games to Swarm |
| Carrion Sprinter | +1 Physical per dead Creature | The same, and Fester | The first card whose damage does not heal |
| Shadow Assassin | Fade by Physical, up to 3 | Fade by card name, no limit | See below |
| Morphic Adept | Awaken | Defy | Only the word changed |

- **Fade** now learns the name of each card that blocked it and failed to stop it. That card can never block it again. It asks the defender for different cards instead of bigger ones.
- **Fester**: combat damage from this unit does not heal at the end of the turn. It always leaves at least 1 Physical at the end of a turn.
- Harden, Defy, Feast and Fade now happen about half as often, because fewer units survive a fight or stay unhurt. Hatching dropped by about a third, even though Psi Hatchling is stronger.
- Mixed Integration plays a third Scout Drone instead of Forced Evolution.
- Two other ways to count are in `data/rules.json` (`battleDamage`). `strength`: the winner takes the loser's Physical without dice, and can fall too; it was in for one version. `die`: the winner takes only the number the loser rolled.
- **Resource Fortification** is permanent: the Creation Unit under it is only depleted, every time it is burned. It was used up by the first burn before. The starter decks stayed as close as they were.

## Round 6: afflictions, and an Industrial deck that gets its Equipment

**Afflictions.** Malware eats 1 Cyber, Leech eats 1 Psionic, at the start of each of the owner's turns. Fester belongs to the same family. Fighting a carrier is enough to catch it, win or lose. The cures changed in round 7.

**What was wrong with Industrial.** It had 4 Equipment cards in 30. It saw 2.3 pieces per game, only 37% of its fighters carried any, and each piece gave +1. In the column "Afflictions and Forge", all pairings had 1,000 games (give or take 3 points).

| Industrial, computer players | Before | Now |
|---|---|---|
| Equipment per game | 2.3 | 4.0 (1.5 of them forged) |
| Games without any | 5% | 2% |
| Fighters carrying Equipment | 37% | 51% |
| Pieces on the table at turn 14 | 1.3 | 1.7 |

| Card | Before | Now | Why |
|---|---|---|---|
| Foundry Titan | 3/0/4. Returns one Equipment from discard, if you control another Robot | 3/0/3. Returns one always. Forge: once per Creation phase, 2 G/P makes a new Servo Harness on one of your Robots or Cyborgs | The factory. Spare Creation Units become Equipment for the rest of the game |
| Stamping Press | New | 2 G/P, Creation Power. Forge on up to two units | Two pieces of Equipment for one card |
| Signal Mite | Looks at the top two cards | 1/0/1, Malware | First carrier |
| Mind Leech | 0/1/1, may swap Psionic for Physical when blocked | 0/2/1, Leech | Second carrier. It dies in the fight and stays in the head of whatever killed it |
| Neural Grip | New | B1, Reactive Power. Leech on one unit, which loses 1 Psionic at once. On your own unit: +2 Physical this turn as well | Slow answer to big Creatures |
| Signal Jam | No abilities this turn | Also gives Malware | |
| Repair Circuit | Prevents 1 ability damage | Cures every affliction, heals all damage, and prevents 1 ability damage | Was hardly ever worth playing |

- **Industrial** plays 2 Stamping Press and 2 Kranthard Armour instead of 2 Equipment Mechanic, 1 Robo Refurb and 1 Cyber Onslaught.
- **Evolution** plays Neural Grip instead of Unstable Carapace, **Swarm** instead of a copy of Brood Recall.
- About one infection in every two games between computer players.

## Round 7: afflictions that matter, and damage on a Stack

| Card | Before | Now | Why |
|---|---|---|---|
| Purge | New | 1 of any colour, Reactive Power. Cures one of your Battle Units, which gets +2 Physical this turn, +1 more per affliction it had | The cure for every type |
| Therabot Seeker, Assembly Wisp | Every Robot and Cyborg could Reboot itself | Reboot is printed on these two and on Suture Architect. Each can treat any of your Robots or Cyborgs | A cure everybody has makes the sickness harmless |
| Suture Architect | 1/1/2 | 2/1/2, Reboot | Mixed Integration has the most Cyborgs, which can catch both sicknesses |

- Malware and Leech now take a **Cyborg to 0**, like everybody else.
- **Mutating cures nothing**, and Cannibals get nothing extra for a sick unit.
- **Evolution** plays Purge instead of its Psi Bolster, **Swarm** instead of its Brood Recall.
- **The owner of a hurt Stack picks which card takes the damage first.** It takes as much as it can, and the rest goes to the other. A card at 0 lives as long as the Stack holds, which is now until the damage has healed at the end of the turn. If the Stack comes apart earlier, that card dies.
- Measured with 1,000 to 1,200 games per pairing. The pairings with Mixed Integration were measured again after Suture Architect got its Cyber.

## Mutate and Feast (keywords)

*Round 4 replaced the word Mutate on Psi Hatchling and Chitin Weaver.*

- **Mutate**: after this unit survives a blocked battle, it gets the effect that follows. Winning is not needed.
- **Feast**: when this unit or its Stack destroys an enemy unit in a blocked battle, it gets the effect that follows.

| Card | Keyword | Was |
|---|---|---|
| Psi Hatchling, Chitin Weaver | Mutate | "Mutation", same effect |
| Siana Commander, Forced Evolution | make a Creature mutate | same effect |
| Marrow Parasite | Feast | "Mutation", although it needed a kill |
| Veydran Executioner, Kyler Revenant, Lodner Predator, Carrion Foundress | Feast | written out in full, same effect |
| Apex Aberration | counts Creatures grown from Mutate or Feast | counted "Mutations", which included Marrow Parasite |

No strengths or costs changed. One effect did: an Apex Aberration no longer counts another Apex Aberration's own bonus, because that bonus comes from neither word.

## Round 2: strengths moved so that every pairing is close

Cyber only matters against Robots and Cyborgs, and Psionic only against Creatures and Cyborgs. Moving a point between them changes some pairings and leaves the others alone. No card text changed in this round, and the strengths here replace the ones further down.

| Card | Was | Now | Why |
|---|---|---|---|
| Vector Sentinel | 2/0/2 | 1/0/3 | A real wall. The main fix for Robot Control against Creatures. |
| Therabot Seeker | 2/0/2 | 1/0/2 | Robot Control was too strong against other machines. |
| Grid Marshal | 3/0/2 | 2/0/2 | Same |
| Countermeasure Array | 3/0/2 | 2/0/2 | Same |
| Nomis Analyzer | 3/0/1 | 2/0/1 | Same |
| Xardy Piercer | 1/0/3 | 2/0/3 | Industrial can stand up to other Robots. |
| Scrap Harvester | 1/0/2 | 2/0/2 | Same |
| Fabricator Drone | 1/0/1 | 2/0/1 | Same |
| Carrion Sprinter | 0/0/3 | 0/1/3 | Swarm is no longer Disoriented for free by psychic Creatures. |
| Brood Carrier | 0/0/1 | 0/1/1 | Same |
| Chitin Weaver | 0/2/2 | 0/1/2 | Starts smaller, and has to earn its growth. |
| Marrow Parasite | 0/2/2 | 0/1/2 | Same |
| Alloy Symbiont | 1/2/2 | 1/1/3 | Mixed holds up better against Robots. |

Decks: Creature Swarm swaps 2 Physical Augmentation for 2 Adaptive Membrane, which return to hand when their bearer dies. Creature Evolution swaps the other way.

## Starter deck changes in round 1

- **Creature Swarm:** −1 Molting, −1 Parasitic Snare, +1 Warend Reaper, +1 Brood Carrier
- **Creature Evolution:** −1 Molting, −1 Carrion Foundress, +1 Unstable Carapace, +1 Apex Aberration
- **Robot Control:** −2 Emergency Firewall, +2 Countermeasure Array

# Round 1, card by card

Rounds 2 and 3 changed some of these cards again. Where they differ, the tables above are what the game uses.

## Evolution

*Surviving a fight changes your Creatures for good. Protect the right one.*

**Psi Hatchling** (B1)
- Was: (no ability)
- Now: Mutation — Hatch: the first time this survives a blocked battle, it gains +1 permanent Psionic and +1 permanent Physical.
- Why: An egg you protect: one survived fight turns the weakest Creature into a real fighter.

**Chitin Weaver** (B1 R2)
- Was: Mutation — After this unit survives a blocked battle in which it lost the Psionic battle, it gains +1 permanent Psionic.
- Now: Mutation — After this survives a blocked battle, it hardens where it was hurt: +1 permanent Psionic if it lost the Psionic battle, otherwise +1 permanent Physical.
- Why: Weaves armour over every wound. The longer it lives, the worse it gets for the enemy.

**Marrow Parasite** (B1 R2)
- Strengths: 0/3/2 → 0/2/2
- Was: Mutation — After this unit or its Stack survives a blocked battle and destroys a Battle Unit under enemy control, compare that destroyed unit’s permanent strengths with this unit’s permanent strengths immediately before the battle. If its Physical was at least as high, gain +1 permanent Physical; otherwise, if its Psionic was higher, gain +1 permanent Psionic. For a destroyed Stack, choose one destroyed member.
- Now: Mutation — When this or its Stack destroys a Battle Unit in combat, it feeds: gain +1 permanent Psionic if that unit’s permanent Psionic was higher than its Physical, otherwise +1 permanent Physical. For a destroyed Stack, choose one member.
- Why: Becomes what it eats.

**Siana Commander** (B2 R2 + burn 1)
- Was: Mutation — At the end of a Battle phase in which another Creature under your control was destroyed, choose one Creature under your control that survived a blocked engagement this phase. If it lost a Psionic battle, it gains +1 permanent Psionic; otherwise it gains +1 permanent Physical. Once per phase across your Siana Commanders.
- Now: Mutation — At the end of each Battle phase, choose one Creature under your control that survived a blocked battle this phase. It gains +1 permanent Psionic if it lost a Psionic battle, otherwise +1 permanent Physical. Once per phase across your Siana Commanders.
- Why: The broodmother: every fight your Creatures survive makes one of them stronger.

**Apex Aberration** (B2 R2 + burn 1)
- Was: Psionic X. If its ability roll is numeric 1 or 2, gain +2 Physical for the turn; if 4 or 5, gain +1 Psionic for the turn.
- Now: Psionic X. Mutation — When created, gain +1 permanent Physical for each other Creature under your control that has a Mutation (maximum +3).
- Why: The end of the evolutionary line: the reward for keeping mutated Creatures alive.

**Shadow Assassin** (B1 R1)
- Strengths: 0/X/2 → 0/X/1
- Was: Psionic X. When its X ability roll resolves, if the numeric result is 1 or 2, gain +1 Physical until end of turn.
- Now: Psionic X. Mind or blade: when its X ability roll is 1 or 2, gain +2 Physical until end of turn.
- Why: A weak mind roll draws the blade; a strong one leaves it a fragile telepath.

**Vesper Ripper** (B1 R1)
- Strengths: 0/2/2 → 0/1/2

**Forced Evolution** (B/R B/R)
- Was: Choose a Creature under your control. Roll red as an ability roll. Numeric odd: +2 Psionic; numeric even: +1 Physical. Until end of turn.
- Now: Choose a Creature under your control. It mutates: choose +1 permanent Psionic or +1 permanent Physical.
- Why: Slow power that lasts, or a surprise that wins a fight now.

**Unstable Carapace** (R1)
- Was: Choose a Creature under your control in a blocked battle. Roll red as an ability roll. Numeric 1–2: +1 Physical; 3–5: +1 Psionic. Until end of turn.
- Now: Choose a Creature under your control in a blocked battle. Choose: +1 Physical, or roll red: 4 or more gives +3 Physical, less gives −1 Physical. Until end of turn. (Obliterate counts as 4.)
- Why: Safe when ahead, a gamble when behind.

## Swarm

*Deaths are fuel, and width is a weapon.*

**Rupture Brute** (R1)
- Strengths: 0/0/3 → 0/0/2
- Was: (no ability)
- Now: Rupture — When this is destroyed in combat, it bursts: deal 1 damage to each enemy unit that fought it.
- Why: Killing it hurts. A cheap body the enemy does not want to fight.

**Brood Carrier** (R1)
- Was: When created, you may reveal another Creature in your hand. If you do, look at the top two Battle cards; return them in either order.
- Now: When this is destroyed, its brood spills out: you may create a Creature with printed total cost 1 from your hand without paying its cost.
- Why: Wants to die at the right moment, with the right card in hand. Feeds Cannibalize.

**Swarm Caller** (B1 R1)
- Strengths: 0/1/2 → 0/1/1
- Was: When created, reveal the top three cards of your Battle Deck. You may put one Creature with printed total cost 1 into your hand; return the rest to the bottom in any order.
- Now: When created, reveal the top three cards of your Battle Deck. You may create one Creature with printed total cost 1 from among them for free. Put the rest on the bottom.
- Why: It calls, and something answers. Deck building decides how often.

**Carrion Sprinter** (R2)
- Strengths: 0/0/2 → 0/0/3
- Was: When another Creature under your control is destroyed during your Battle phase, this gains +1 Physical until end of turn, once per turn.
- Now: Whenever another Creature is destroyed during a Battle phase, on either side, this smells blood: +1 Physical until end of turn (maximum +2 each turn).
- Why: Order your battles so that the deaths come first.

**Trangarey Scythe** (B1 R1)
- Was: When attacking, if you declared at least two other attacking units, this gains +1 Physical for that battle phase.
- Now: Pack hunter: when attacking, gain +1 Physical for every two other attacking units you declared (maximum +3) for that battle phase.
- Why: Six attackers make it a monster; alone it is ordinary.

**Brood Recall** (B/R)
- Cost: B1 R1 → B/R

## Robot Control

*Pay to take the luck out of a fight.*

**Therabot Seeker** (G1 P1)
- Strengths: 2/0/1 → 2/0/2
- Same text, but Lock-On itself is much stronger (below).

**Targeting Node** (G1)
- Was: During a blocked battle involving another Robot under your control, pay G1: that Robot may Calibrate its Cyber die. Once per Battle phase.
- Now: Once each Battle phase, in a blocked battle involving another Robot under your control, deplete G1: that Robot’s enemy is painted. Its Physical die is fixed on face 1 (Lock-On).
- Why: Never fights if it can help it; it points and others shoot.

**Grid Marshal** (G2 P1)
- Was: Protocol — Scan: this gains Lock-On (deplete G1). Guard: when this defends, it may Calibrate its Physical die.
- Now: Protocol — Scan: Robots under your control have Lock-On (deplete G1). Guard: when Robots under your control defend, they may Calibrate their Physical die.
- Why: A field commander: one switch changes how the whole line fights.

**Countermeasure Array** (G2 P1)
- Was: Lock-On (deplete G1).
- Now: Lock-On (deplete G1). Countermeasures: when an opponent attacks you with three or more units, deal 1 damage to up to three of the attackers.
- Why: Built for swarms: the wider they come, the better it works.

**Signal Jam** (G1)
- Was: Choose one Battle Unit under enemy control. It cannot use optional activated abilities until end of turn. Does not remove static abilities or mandatory rolls.
- Now: Choose one Battle Unit under enemy control. Until end of turn it has no abilities, and it loses every temporary strength gain it has now.
- Why: The answer to a pumped attacker: wait for the investment, then cut the signal.

**Emergency Firewall** (G1 P1)
- Was: In response to a Reactive Power that targets exactly one of your Robots or Cyborgs and would prevent it from attacking or defending, cancel that Reactive Power. Paid costs are not refunded.
- Now: In response to an enemy Power that targets one or more of your Robots or Cyborgs, cancel that Power. Paid costs are not refunded.
- Why: A true counter, but only for machines.

## Industrial and shared Robots

*Machines that need parts.*

**Scrap Hulk** (P1)
- Was: (no ability)
- Now: Dead weight: no engine of its own. This can attack only while it is equipped or in a Stack.
- Why: The biggest cheap body in the game. Give it an engine, or leave it as a wall.

**Scout Drone** (G1)
- Was: (no ability)
- Now: When created, look at the top card of your Battle Deck. You may put it on the bottom.
- Why: It scouts ahead.

## Mixed

*Stacks that grow, draw cards and split under fire.*

**Patchwork Initiate** (A1)
- Was: (no ability)
- Now: Borrowed strength: while Stacked, gain +1 Physical.
- Why: Nothing alone, solid beside anyone.

**Relay Chimera** (G/B)
- Strengths: 1/0/1 → 1/1/1

**Neural Interface** (G1 B1)
- Strengths: 2/1/1 → 2/1/2
- Was: When Stacked with a Creature, its X ability roll may be rerolled once; keep the new result.
- Now: Second thought: once per turn, when this or its Stack survives a blocked battle in which it won the Cyber or Psionic battle, draw a Battle card.
- Why: Reads what it beats. Winning the mind matters even when nothing dies.

**Alloy Symbiont** (R1 P1)
- Strengths: 1/1/2 → 1/2/2
- Was: After its Stack survives a blocked battle in which it lost a Cyber or Psionic battle, you may deplete P1 for Cyber or R1 for Psionic. Its non-Cyborg partner gains +1 permanent strength in that lost channel, if its type can use it. Choose at most one channel.
- Now: After its Stack survives a blocked battle, you may deplete P1 or R1: its partner gains +1 permanent Physical.
- Why: Leaves a piece of itself in every partner.

**Acorbeac Destroyer** (G1 B1 P1)
- Strengths: 1/2/2 → 1/2/3

**Suture Architect** (B1 P1)
- Was: During your Creation, once per turn, you may relocate one Equipment between this and another legal unit under your control, paying its move cost. If you do, this gains +1 Psionic until end of turn.
- Now: During your Creation, once per turn, you may relocate one Equipment between this and another legal unit under your control, paying its move cost. If you do, this gains +1 Physical until end of turn.

**Crosslink** (G/B R/P)
- Was: During the Power window, choose one of your existing Stacks. It gains +1 Cyber and +1 Psionic until it separates.
- Now: During the Power window, choose one of your existing Stacks. It gains +1 Cyber, +1 Psionic and +1 Physical until it separates.

**Emergency Separation** (G/B R/P)
- Was: During the Power window, split one of your Stacks. Choose one member to remain engaged; the other returns to your Lab depleted.
- Now: During the Power window, split one of your Stacks. The member you choose stays in the battle and gains +2 Physical until end of turn; the other returns to your Lab, safe and ready.
- Why: Turns a lost Stack fight into a rescue, or a trap.

## Lock-On (keyword)

- Was: only against an enemy *ability roll*, which most units never make (used once in 100 games).
- Now: also before any blocked battle, pay the cost to fix the enemy’s Physical die on face 1 (+1, no icons, no re-roll).
- Why: with Calibrate on your own die, Robot Control can make a fight certain, at the price of a Creation Unit.
