export interface Writing {
  id: string
  kind: 'note' | 'document'
  text: string
  exact: string
  paraphrase: string
}

const notes: readonly (readonly [text: string, exact: string, paraphrase: string])[] = [
  ['Call the plumber\nThe kitchen tap drips all night and the washer is worn.', 'plumber washer', 'fixing a leaky faucet'],
  ['Gift ideas for Dad\nLeather wallet, a good torch, or tickets to the cricket.', 'leather wallet torch', 'what to buy my father for his birthday'],
  ['Onboarding emails\nSend the first message within an hour, then one on day three.', 'onboarding emails day three', 'welcoming new customers after they join'],
  ['Why we lost the Harlow deal\nThey wanted invoices in euros and we could not promise a date.', 'Harlow invoices euros', 'reasons a sale fell through'],
  ['Sourdough timing\nMix at nine, fold every half hour, bake the next morning.', 'sourdough fold', 'schedule for making a loaf at home'],
  ['Standup notes\nMira is blocked on the export bug. Theo ships billing on Thursday.', 'standup Mira export bug', 'what the team is working on this week'],
  ['Paint for the hallway\nA warm off-white in eggshell, two tins should cover it.', 'hallway eggshell tins', 'choosing a wall colour for the corridor'],
  ['Headline drafts\nKeep what moves you. Never lose a good idea again.', 'headline drafts', 'slogans for the landing page'],
  ['Back pain exercises\nCat-cow, bird dog and a short walk after lunch.', 'bird dog cat-cow', 'stretches for a sore spine'],
  ['Allotment plan\nBeans along the fence, courgettes in the sunny corner.', 'allotment courgettes', 'where to grow vegetables'],
  ['Interview with a nurse\nShe writes on her glove because the tablet is always charging.', 'nurse glove tablet', 'research with hospital staff'],
  ['Backup routine\nCopy the photos to the external drive on the first of each month.', 'external drive photos monthly', 'protecting files against a broken disk'],
  ['Mortgage questions\nAsk about the early repayment fee and how long the rate is fixed.', 'early repayment fee', 'things to check before borrowing for a house'],
  ['Kyoto in April\nStay near Gion, rent bicycles, and book the moss temple early.', 'Kyoto Gion moss temple', 'holiday in Japan during spring'],
  ['Button states\nHover lifts by one step, pressed sinks, disabled loses its shadow.', 'button hover pressed disabled', 'how controls react to the mouse'],
  ['Phone settings for Grandma\nLarger text, louder ringer, and hide everything but calls.', 'larger text louder ringer', 'making a mobile easy for an elderly relative'],
  ['Script for the short film\nTwo sisters argue in a parked car while the rain gets louder.', 'two sisters parked car', 'a story about siblings quarrelling'],
  ['Meeting-free Wednesdays\nNobody books anything so that long pieces of work get finished.', 'meeting-free Wednesdays', 'protecting time for deep focus'],
  ['Allergy list\nThe twins cannot have peanuts or kiwi, and Sam avoids shellfish.', 'peanuts kiwi shellfish', 'foods the children must not eat'],
  ['Bike service\nNew brake pads, true the rear wheel and oil the chain.', 'brake pads rear wheel', 'repairs my bicycle needs'],
  ['Naming the kitten\nBiscuit, Pepper, Juno. Lena votes for Biscuit.', 'kitten Biscuit Pepper Juno', 'what to call our new cat'],
  ['Pricing experiment\nHalf the visitors see a yearly plan first. Check sign-ups in two weeks.', 'visitors yearly plan sign-ups', 'testing how much people will pay'],
  ['Emergency numbers\nNeighbour with the spare key, the vet, and the boiler company.', 'spare key boiler company', 'who to ring when something goes wrong'],
  ['Museum label writing\nStart with what the visitor can see, then say why it matters.', 'museum label visitor', 'advice for describing artworks to the public'],
  ['Choir rehearsal\nAltos are flat in bar twelve. Bring pencils on Tuesday.', 'altos bar twelve', 'practice for the singing group'],
  ['Insurance claim\nThe hail cracked both skylights, photos are on my phone.', 'hail skylights', 'getting money back for storm damage'],
  ['Reading glasses\nThe optician said plus one point five for close work.', 'optician plus one point five', 'eyesight prescription'],
  ['Campsite checklist\nMallet, gas stove, head torches and the big groundsheet.', 'mallet groundsheet', 'what to pack for sleeping in a tent'],
  ['Error copy rules\nSay what happened, what is safe, and the one thing to do next.', 'error copy rules', 'writing helpful failure messages'],
  ['Marathon playlist\nStart slow, nothing above one hundred and sixty beats until mile ten.', 'playlist beats mile ten', 'songs to jog to'],
  ['Landlord email\nThe bathroom mould is back and the fan has never worked.', 'bathroom mould fan', 'complaint about damp in the flat'],
  ['Chess club budget\nTwelve boards, four clocks and a room for thirty weeks.', 'twelve boards four clocks', 'costs of running a hobby society'],
  ['Font pairing\nA sturdy grotesque for headings with a soft old-style serif for text.', 'grotesque old-style serif', 'which typefaces look good together'],
  ['Night feeds\nHe wakes at one and four, Priya takes the early one.', 'wakes at one and four', 'looking after a newborn in the small hours'],
  ['School run rota\nMonday us, Tuesday the Okafors, Friday whoever is free.', 'Okafors rota', 'taking turns to drive the kids to class'],
  ['Server move\nFreeze writes at midnight, copy the database, then switch the address.', 'freeze writes midnight', 'migrating our hosting with little downtime']
]

const documents: readonly (readonly [title: string, body: string, exact: string, paraphrase: string])[] = [
  ['Tenancy agreement', 'The tenant pays rent on the first day of each month. Notice is two months in writing. Smoking is not allowed in any room.', 'tenancy agreement notice', 'contract for renting a home'],
  ['Annual accounts', 'Turnover rose by nine percent. Staff costs were the largest expense and the dividend is unchanged.', 'turnover dividend', 'how the company did financially last year'],
  ['Boiler manual', 'If the pressure falls below one bar, open the filling loop slowly until the needle returns to green.', 'filling loop pressure needle', 'instructions for the central heating'],
  ['Patient leaflet', 'Take one tablet with food twice a day. Do not drive if you feel drowsy.', 'one tablet drowsy', 'how to use this medicine safely'],
  ['Bird survey', 'Volunteers counted herons, lapwings and one kingfisher along the lower river.', 'herons lapwings kingfisher', 'wildlife seen by the water'],
  ['Brand guide', 'Leave clear space around the mark equal to its height. Never stretch, tilt or outline it.', 'clear space around the mark', 'rules for using our logo'],
  ['Fire procedure', 'Leave by the nearest exit, do not use the lifts, and gather at the car park.', 'nearest exit lifts car park', 'evacuating the building'],
  ['Knitting pattern', 'Cast on eighty stitches in the round, rib for five centimetres, then change to stockinette.', 'cast on eighty stitches', 'making a woolly hat by hand'],
  ['Travel policy', 'Staff fly economy under six hours and keep every receipt for meals.', 'economy six hours receipt', 'what employees may spend on trips'],
  ['Wine notes', 'The Riesling is dry with lime and slate, best with grilled prawns.', 'Riesling lime slate', 'which bottle goes with seafood'],
  ['Census of trees', 'Forty limes, eleven oaks and a hollow beech stand in the churchyard.', 'hollow beech churchyard', 'what grows around the chapel'],
  ['Privacy notice', 'We keep your address for two years and never sell it to anyone.', 'keep your address two years', 'how personal data is handled']
]

export const writings: readonly Writing[] = [
  ...notes.map(([text, exact, paraphrase], at) => ({ id: `note-${at}`, kind: 'note' as const, text, exact, paraphrase })),
  ...documents.map(([title, body, exact, paraphrase], at) => ({ id: `document-${at}`, kind: 'document' as const, text: `${title}\n${body}`, exact, paraphrase }))
]

export const absent: readonly string[] = [
  'submarine periscope', 'karate tournament', 'nuclear reactor cooling tower', 'surfing competition in Hawaii', 'beekeeping suit', 'escalator maintenance', 'penguins on an iceberg', 'space station docking', 'ferris wheel at night', 'orthodontic retainer case',
  'unicycle repair', 'lava flowing into the sea', 'forklift licence', 'octopus in a jar', 'snowplough on a motorway', 'telescope mirror polishing', 'roller derby', 'cactus nursery in Arizona', 'wind turbine blade', 'traffic light wiring',
  'scuba diving certificate', 'basketball hoop installation', 'panda eating bamboo', 'skyscraper window cleaning', 'helicopter rescue', 'electric guitar amplifier', 'laser eye surgery', 'subway tunnel map', 'kangaroo crossing sign', 'robot vacuum parts',
  'ice hockey goalkeeper', 'bowling alley shoes', 'giraffe at a zoo', 'solar eclipse glasses', 'barcode scanner driver', 'trampoline park', 'jet ski rental', 'parking meter coins', 'microscope slide of bacteria', 'motorway toll booth',
  'golf buggy battery', 'polar expedition sled', 'karaoke machine', 'dishwasher error code', 'aircraft carrier deck', 'sumo wrestling', 'tattoo removal', 'velodrome cycling', 'rubber duck race', 'crane lifting containers'
]

export const absentForTuning: readonly string[] = [
  'volcano observatory', 'pinball machine', 'sewing machine needle', 'lighthouse keeper logbook', 'moped helmet', 'air traffic control tower', 'blood donation van', 'wheat harvest combine', 'bungee jumping', 'snorkel and fins',
  'airport baggage carousel', 'swimming pool filter', 'fencing foil', 'concrete mixer truck', 'tarantula terrarium', 'sushi conveyor belt', 'cable car over a gorge', 'gas station forecourt', 'circus trapeze', 'horse trailer hitch',
  'inflatable castle', 'chainsaw safety', 'weather balloon launch', 'jellyfish aquarium', 'prison cell door', 'football stadium floodlights', 'smoke alarm battery', 'hot air balloon basket', 'dinosaur skeleton', 'zebra herd',
  'shipping port cranes', 'nail salon', 'rugby scrum', 'cable television remote', 'windsurfing', 'polaroid camera', 'fire extinguisher inspection', 'cricket umpire signals', 'gold mine tunnel', 'electric scooter charger',
  'water slide', 'ant colony', 'typewriter ribbon', 'radio telescope dish', 'snowboard bindings', 'cheese factory', 'postal sorting office', 'garden gnome', 'oil rig platform', 'ambulance siren',
  'crossword puzzle', 'hedge maze', 'tennis racket strings', 'coral reef', 'gravel driveway', 'soap bubble machine', 'hospital operating theatre', 'photocopier jam', 'pirate treasure map', 'rollercoaster loop',
  'yoga retreat', 'vending machine snacks', 'traffic cone', 'kite festival', 'paintball arena', 'satellite antenna', 'crocodile swamp', 'log cabin sauna', 'jigsaw puzzle pieces', 'moon landing footprint',
  'welding mask', 'squash court', 'steam locomotive', 'bicycle courier', 'hamster wheel'
]
