# R2 validation dataset (spec R2). Frozen with the suite version — edits are deliberate, versioned.
# Tier 1: literature-established analogies (spec seed list) — extractor representations MUST match.
TRUE_PAIRS: list[tuple[str, str]] = [
    ("Electrons orbit the nucleus because electrostatic attraction pulls them inward while their motion keeps them from falling in.",
     "Planets orbit the sun because gravity pulls them inward while their momentum keeps them from falling in."),
    ("Heat flows from a hot body to a cold one, driven by the temperature difference, until both reach the same temperature.",
     "Water flows from a high tank to a low one, driven by the pressure difference, until both levels equalize."),
    ("Boom and bust cycles emerge when rising prices attract investors whose buying pushes prices further, until the pool of buyers is exhausted and the market collapses.",
     "Predator and prey populations cycle: abundant prey feeds predator growth, predators overconsume prey, prey scarcity then starves the predators back down."),
    ("Just before a depressive episode, a person's mood recovers more and more slowly from small setbacks, an early warning that the system is losing resilience.",
     "Just before an ecosystem shifts to a degraded state, it recovers more and more slowly from small disturbances — critical slowing down warns of the tipping point."),
    ("In an electrical circuit, voltage drives current through a resistor, and resistance limits how much current flows.",
     "In a hydraulic system, pressure drives water through a pipe, and the pipe's narrowness limits how much water flows."),
    ("An epidemic spreads as each infected person transmits the pathogen to several susceptible contacts, who then transmit it onward.",
     "An idea diffuses as each adopter shares it with several receptive acquaintances, who then share it onward."),
    ("Cheetahs and gazelles evolve ever greater speed in response to each other, yet neither gains a lasting advantage.",
     "In Red Queen competition, parasites and hosts continually escalate defenses and counter-defenses while their relative fitness stays flat."),
    ("Each herder adds cattle to the shared pasture because the private gain exceeds their share of the damage, until overgrazing destroys the commons.",
     "Each fishing fleet takes more catch because the private gain exceeds its share of the loss, until the fishery collapses from overfishing."),
    ("A gambler with a small bankroll making fair bets will eventually hit zero, and the smaller the bankroll the sooner ruin arrives.",
     "A small population fluctuating randomly in size will eventually hit extinction, and the smaller the population the sooner it winks out."),
    ("In supply chains, small changes in retail demand amplify into wild swings in factory orders because each stage reacts to delayed, distorted signals.",
     "In a shower with a slow-responding tap, small temperature adjustments overshoot into swings between scalding and freezing because feedback arrives late."),
]

# Tier 2: random negatives — unrelated in BOTH topic and structure; must NOT match.
RANDOM_NEGATIVES: list[tuple[str, str]] = [
    ("Sourdough bread rises because wild yeast ferments sugars and the resulting gas is trapped by the gluten network.",
     "The supreme court's docket is set by granting certiorari to a small fraction of petitions each term."),
    ("A violin string's pitch rises with tension and falls with length, following the physics of standing waves.",
     "Container ships save fuel by traveling more slowly, since drag grows with the square of speed."),
    ("Photosynthesis converts sunlight, water, and carbon dioxide into glucose inside chloroplasts.",
     "Medieval guilds restricted entry to a craft through long apprenticeships and membership fees."),
    ("A hash table gives constant-time lookup by mapping each key to a bucket index.",
     "Coral reefs bleach when warm water makes corals expel their symbiotic algae."),
    ("Vaccines train the immune system by presenting a harmless piece of a pathogen.",
     "Skyscrapers sway in the wind, so engineers add tuned mass dampers near the top."),
    ("The moon causes tides by pulling the near-side ocean harder than the far side.",
     "Compilers translate source code into machine instructions through parsing and code generation."),
    ("Honeybees communicate the direction of food through a waggle dance oriented to the sun.",
     "Sovereign bond yields rise when investors demand compensation for expected inflation."),
    ("Glaciers carve U-shaped valleys as their weight grinds rock over millennia.",
     "A jury must reach a unanimous verdict after deliberating on the evidence presented at trial."),
    ("Neurons fire when incoming signals push the membrane potential past a threshold.",
     "Renaissance painters achieved depth using linear perspective toward a vanishing point."),
    ("Recycling aluminum saves most of the energy needed to smelt new metal from ore.",
     "A chess endgame with king and rook versus king is a forced win with correct technique."),
]

# Tier 3: HARD negatives — surface-near / structure-far (shared vocabulary, different causal
# skeletons). The thesis-killing failure: matching these means the extractor is still topical.
HARD_NEGATIVES: list[tuple[str, str]] = [
    ("A meme goes viral as each person who sees it shares it with several others, spreading it through the social network.",
     "A patient's viral load falls under antiviral treatment as the drug blocks replication faster than the virus can copy itself."),
    ("A market crash unfolds as falling prices trigger margin calls, whose forced selling pushes prices down further.",
     "A program crash happens when a null pointer is dereferenced and the operating system kills the process."),
    ("Congestion pricing on a network charges users more at peak times so demand spreads away from the bottleneck.",
     "Pruning a neural network removes low-weight connections so the model runs faster with little accuracy loss."),
    ("Social media engagement grows through a habit loop: notifications cue a check-in, variable rewards reinforce the habit, and use becomes automatic.",
     "Social media ad engagement is allocated by auction: advertisers bid for impressions and the platform sells attention to the highest bidder."),
    ("Bank runs feed on themselves: withdrawals signal distress, which prompts more withdrawals until reserves are gone.",
     "Marathon runners hit the wall when glycogen reserves are depleted and the body must switch to burning fat."),
    ("A wildfire spreads as heat from burning trees ignites neighboring trees, each new fire igniting the next.",
     "A fire sale is when a firm must sell assets quickly at steep discounts because it needs cash immediately."),
    ("Inflation expectations become self-fulfilling: workers demand raises, firms raise prices, confirming the expectations.",
     "A balloon inflates until the rubber reaches its elastic limit, after which more air bursts it."),
    ("Traffic waves form when one driver brakes, the follower brakes harder, and the delayed overreaction propagates backward.",
     "Ocean waves form when wind transfers energy to the water surface over a long fetch."),
    ("Antibiotic resistance spreads because the drug kills susceptible bacteria and leaves resistant mutants to multiply.",
     "Resistance in an electrical circuit converts electrical energy to heat as current flows through a conductor."),
    ("An echo chamber forms online as recommendation algorithms feed users content that confirms what they already engage with.",
     "An echo forms in a canyon as sound waves reflect off rock walls and return after a delay."),
]

# Paraphrase set: ONE underlying question, ≥10 surface forms (spec B1 AC: ≥90% same schema_tag).
PARAPHRASES: list[str] = [
    "Why do fast-growing online communities so often collapse after their peak?",
    "What makes rapidly expanding communities burn out and fall apart?",
    "How come internet forums that grow explosively tend to die just as fast?",
    "Explain why communities that scale too quickly frequently implode.",
    "What is the mechanism behind boomtown communities collapsing after rapid growth?",
    "Why does explosive membership growth so often precede a community's death?",
    "What causes online groups that balloon in size to disintegrate soon after?",
    "How do thriving fast-growth communities end up collapsing under their own success?",
    "Why can't most communities survive their own rapid expansion?",
    "What drives the boom-then-bust pattern in fast-growing social platforms?",
]
