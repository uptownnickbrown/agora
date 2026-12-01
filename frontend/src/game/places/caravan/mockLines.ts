/* The five visitors' own words, copied from backend/app/services/caravan_lines.py (the first few of each
   bank) so the Lab's pretend server talks the way the real one does. Lab only: the game never ships these
   to a player, the server sends every line. Regenerate if the banks are rewritten. */
export const BLURBS: Record<string, string> = {
  "mirela": "Proud and theatrical. Sweetening goes a long way with her; stubbornness does not.",
  "tam": "Easygoing and generous with ground. Hard to offend, happy to talk all day.",
  "sable": "Always in a hurry. Meet her quickly and she moves fast; dawdle and she is gone.",
  "vex": "Opens hard and gives ground slowly. Respects a firm hand, distrusts sweetness.",
  "alms": "Endlessly patient and gentle. Kindness moves him; stubbornness only saddens him."
};

export const LINES: Record<string, Record<string, any>> = {
 "mirela": {
  "opening_buys": [
   "Mirela has crossed three deserts and smelled your {good} from the second one. {offer} each for {qty}.",
   "Mirela wants {qty} {good}. Mirela offers {offer} apiece. The camels are witnesses.",
   "Ah, {good}. Mirela will pay {offer} each for {qty}, and she is already being generous.",
   "The Dune Caravan requires {qty} {good}. Mirela opens at {offer} each. Try to look grateful.",
   "Mirela does not browse. Mirela buys. {qty} {good}, {offer} a piece."
  ],
  "opening_sells": [
   "Mirela carries {good} across the dunes so that you need not. {qty} of them, {offer} each.",
   "{qty} {good}, carried by camel and blessed by sandstorm. Mirela asks {offer} apiece.",
   "Mirela has {qty} {good} and no wish to carry them home. {offer} each, and that is a gift.",
   "Behold, {good}. Mirela parts with {qty} at {offer} each, and only because she likes your stall.",
   "The Dune Caravan offers {qty} {good}. Mirela names {offer} apiece. Gasp if you must."
  ],
  "insulted": [
   "Mirela has been robbed by bandits with better manners. It is still {offer}.",
   "{ask}? Mirela will pretend the wind said that. {offer}.",
   "For {ask}, Mirela expects the {good} to sing. {offer}, as before.",
   "The camels laughed. Camels do not laugh. {offer}.",
   "Mirela came for trade, not for comedy. {offer} stands."
  ],
  "firm": [
   "Too {high}. Mirela moves a little, because she is gracious: {offer}.",
   "Mirela bends like a palm, not like a reed. {offer}.",
   "{ask} is a mirage. {offer} is water. Choose.",
   "Mirela can come {up} to {offer}. Notice how little that was.",
   "You are far away still. Mirela takes one step: {offer}."
  ],
  "conceding": [
   "Now you speak a language Mirela knows. {offer}.",
   "Closer. Mirela comes {up} to {offer} and feels the camels judging her.",
   "Mirela is moved. Slightly. {offer}.",
   "Very well, a real step: {offer}.",
   "You bargain like someone raised properly. {offer}."
  ],
  "tempted": [
   "Oh, that is a number Mirela could love. {offer} now, and she is thinking hard.",
   "Mirela's hand twitched toward her purse. You saw nothing. {offer}.",
   "{ask}... Mirela should not be smiling. {offer}, and we are nearly family.",
   "You are very close to making Mirela happy. {offer}.",
   "Mirela is tempted, and Mirela is never tempted before noon. {offer}."
  ],
  "delighted": [
   "Done! Mirela shakes your hand and counts her fingers after. A compliment.",
   "A deal at {offer}. Mirela will speak well of you in at least two deserts.",
   "Mirela accepts. Somewhere a camel sighs with relief.",
   "{offer} it is. You haggle like a dune cat. Mirela approves.",
   "Agreed. Mirela will remember this stall when the wind turns."
  ],
  "walking": [
   "Mirela has dunes to cross and patience to save. Farewell.",
   "Enough. Mirela does not haggle past sunset, and you have made it feel like sunset.",
   "The caravan moves on. Mirela wishes you customers with shorter memories.",
   "Mirela walks. The camels were ready an hour ago.",
   "No deal. Mirela leaves you with your principles. May they keep you warm."
  ],
  "remembering": {
   "hard": [
    "You again. {when} you out-haggled Mirela, and Mirela does not forget arithmetic. No theatre today.",
    "Mirela remembers {when}. The camels still speak of it. She will open honestly this time."
   ],
   "soft": [
    "Ah, the generous one from {when}. Mirela has been looking forward to this.",
    "Mirela remembers you fondly. {when} you barely argued. Let us see if that was a habit."
   ],
   "you_walked": [
    "{when} you turned your back on Mirela. Mirela noticed. Mirela returned anyway, which is practically an apology.",
    "You walked away {when}. Mirela respects legs. Today she brings a better beginning."
   ],
   "they_walked": [
    "{when} Mirela left in the middle of your sentence. She has a little less patience today, so finish it quickly."
   ],
   "fair": [
    "Mirela remembers a fair deal {when}. She has come back for another.",
    "The stall with the honest scales. {when} went well. Mirela is in a good mood, by her standards."
   ]
  },
  "last_word": [
   "That is Mirela's last word.",
   "Mirela has finished moving.",
   "The dune stops here."
  ],
  "waved_off": [
   "As you wish. Mirela's silver travels on.",
   "No? Mirela shrugs in three languages.",
   "Then the camels and Mirela take their leave.",
   "Mirela accepts your no with grace and a small sniff."
  ]
 },
 "tam": {
  "opening_buys": [
   "Old Tam's been buying {good} since before your granddad had teeth. {offer} each for {qty}, how's that sit?",
   "Well now. {qty} {good} would fit nicely on the mule. I'll give {offer} apiece.",
   "Clementine's the mule. She says {offer} each for {qty} {good}. I never argue with Clementine.",
   "Don't mind me, just an old peddler after {qty} {good}. Say {offer} each to start us off.",
   "My knees say rain and my purse says {offer} each. {qty} {good}, if you can spare them."
  ],
  "opening_sells": [
   "Got {qty} {good} in the cart that'd suit you. {offer} each, and I'll throw in the story of where they came from.",
   "Old Tam's selling {good} today. {qty} of them at {offer} apiece, before the mule eats them.",
   "Clementine carried these {good} over two hills and wants it known. {offer} each for {qty}.",
   "You look like someone who needs {qty} {good}. I look like someone who has them. {offer} each.",
   "{qty} {good}, barely travelled. Call it {offer} apiece to begin with."
  ],
  "insulted": [
   "Ho! {ask}? I've been kicked by the mule and it hurt less. Still {offer}.",
   "Now, I'm old, but I'm not that old. {offer}, same as before.",
   "My late wife would've laughed you out of the yard. Kindly, mind. {offer}.",
   "{ask}. I'll just let that one sit there and think about what it's done. {offer}.",
   "Clementine's ears went flat, and she's a good judge. {offer}."
  ],
  "firm": [
   "Bit {high} for these old bones. I can come {up} to {offer}.",
   "Tell you what, {offer}. That's me stretching, and I don't stretch far these days.",
   "Hmm. No. But I'll shuffle {up} to {offer} for the conversation.",
   "{ask}'s a touch {high}. Let's say {offer} and keep being friends.",
   "I can do {offer}. Any {more} and Clementine goes without oats."
  ],
  "conceding": [
   "There, now we're getting somewhere. {offer}.",
   "You're wearing me down, and I've been worn down by experts. {offer}.",
   "Ah, go on then. {offer}.",
   "That's a neighbourly step. Here's mine: {offer}.",
   "Closer and closer, like a mule to a carrot. {offer}."
  ],
  "tempted": [
   "Oh, now. That's a number a man could shake on. I'm at {offer} and wobbling.",
   "You've nearly got me. {offer}, and I'm only holding out from habit.",
   "{ask}... Clementine just nodded. Traitor. {offer}.",
   "That's close enough to smell. {offer}.",
   "I shouldn't say this, but you're right about where I'd like to be. {offer}."
  ],
  "delighted": [
   "Done! Put it there. Mind the grip, it's the arthritis.",
   "Shook on at {offer}. That's as good as ink, and cheaper.",
   "A fine deal. Clementine will hear all about it, whether she likes it or not.",
   "There we are. Everybody's a little happy, and that's the best kind of happy.",
   "Sold, settled and square. You've a gift for this."
  ],
  "walking": [
   "Well, I tried. Clementine and I'll be getting on.",
   "No hard feelings. My feet just want to be somewhere the prices are.",
   "That's my patience gone, and I had a fair bit when I got here. Be well.",
   "I'll leave you to it. There's a village over the hill with softer hearts.",
   "Can't be done today, friend. The road's calling, and it's less stubborn than you."
  ],
  "remembering": {
   "hard": [
    "I remember you! {when} you talked me out of my boots, near enough. I'll save us both the dancing.",
    "Clementine still gives me looks about {when}. I'll start nearer the mark this time."
   ],
   "soft": [
    "Ah, my favourite stall. {when} you were kindness itself. Let's see how kind you're feeling.",
    "You went easy on an old man {when}. I'd be a fool not to try my luck again."
   ],
   "you_walked": [
    "You walked off on me {when}, and fair enough. I've brought a better opening and a clean hat.",
    "We didn't finish our chat {when}. I'll begin a bit friendlier, how's that?"
   ],
   "they_walked": [
    "I left in a huff {when}, and my knees regretted every step. Bit less patience in the tank today, mind."
   ],
   "fair": [
    "Good to see you. {when} was a square deal, and I don't forget a square deal.",
    "Back again, like a bad penny with a mule. {when} went nicely, so here I am."
   ]
  },
  "last_word": [
   "That's as far as the cart goes.",
   "And that's my last word, on my late wife's good name.",
   "I've no more moving left in me."
  ],
  "waved_off": [
   "Fair enough. Another day, another stall.",
   "No harm done. Mind how you go.",
   "Right you are. Clementine, we're leaving.",
   "Suit yourself, friend. The offer was honest."
  ]
 },
 "sable": {
  "opening_buys": [
   "{qty} {good}. {offer} each. I have a tide to catch.",
   "Sable buys {good}. {qty} of them, {offer} apiece. Quick, now.",
   "{offer} each for {qty} {good}. Sable does not say it twice.",
   "You have {good}. I have coin and no time. {offer} each, {qty}.",
   "Short version: {qty} {good}, {offer} a piece. There is no long version."
  ],
  "opening_sells": [
   "{qty} {good}. {offer} each. They smell of cardamom. No extra charge.",
   "Sable sells {good} today. {qty} at {offer} apiece. Decide quickly.",
   "{offer} each for {qty} {good}. The price of speed is included.",
   "I ran these {good} past two toll gates. {qty} of them, {offer} each.",
   "{qty} {good}, {offer} a piece. Ask where they came from and the price changes."
  ],
  "insulted": [
   "No. {offer}.",
   "{ask}. Funny. I do not have time for funny. {offer}.",
   "Sable heard that. Sable is ignoring that. {offer}.",
   "You are spending my time like it is yours. {offer}.",
   "Wrong direction. {offer}."
  ],
  "firm": [
   "Too {high}. {offer}.",
   "{offer}. That was me moving. Blink and you missed it.",
   "I can go {up} to {offer}. The clock is running.",
   "Not {ask}. {offer}.",
   "A small step, because I am in a hurry: {offer}."
  ],
  "conceding": [
   "Better. {offer}.",
   "Now we are moving. {offer}.",
   "Good. {offer}. Keep that pace.",
   "{offer}. See how quick this can be?",
   "A real step. Here is mine: {offer}."
  ],
  "tempted": [
   "Hm. {offer}. I am nearly late and nearly agreed.",
   "That is close. {offer}.",
   "{ask} is a number Sable could ride away with. {offer}.",
   "Almost. {offer}. Do not make me say almost twice.",
   "You are right at the edge of yes. {offer}."
  ],
  "delighted": [
   "Done. Fastest deal this side of the river.",
   "{offer}. Shake. Gone.",
   "Deal. You may tell people Sable smiled. They will not believe you.",
   "Good. Clean. Quick. I will come back to this stall.",
   "Agreed. That saved me an hour, and I price my hours high."
  ],
  "walking": [
   "Out of time. Out of patience. Goodbye.",
   "No. Sable rides.",
   "This took too long. It will take no longer.",
   "The tide does not wait and neither do I.",
   "We are done. Not angrily. Just quickly."
  ],
  "remembering": {
   "hard": [
    "You. {when} you were quick and expensive. I skipped the theatre this time.",
    "Sable remembers {when}. Sharp deal. I will start closer and save us both the time."
   ],
   "soft": [
    "The easy stall from {when}. Good. I am in a hurry.",
    "You agreed fast {when}. I liked that. I will try my luck again."
   ],
   "you_walked": [
    "You left first {when}. Nobody leaves first on Sable. Better opening today.",
    "{when} you walked. Efficient. I brought a sharper start."
   ],
   "they_walked": [
    "{when} you wasted my morning. Shorter fuse today."
   ],
   "fair": [
    "{when} was quick and fair. Again.",
    "I remember this stall. No trouble {when}. Let us repeat it."
   ]
  },
  "last_word": [
   "Last number.",
   "That is it. Sable does not say it twice.",
   "Final. Decide."
  ],
  "waved_off": [
   "Fine. Gone.",
   "Your loss. Briefly mine.",
   "No? Then I am already elsewhere.",
   "Understood. Next stall."
  ]
 },
 "vex": {
  "opening_buys": [
   "Grandmother Vex wants {qty} {good}, poppet. {offer} each, and don't make that face.",
   "I'm old, not foolish. {offer} apiece for {qty} {good}.",
   "Let's not waste my remaining years. {qty} {good}, {offer} each.",
   "I've buried three husbands and out-haggled all of them. {offer} each for {qty} {good}.",
   "Those {good} will do. {offer} apiece, {qty} of them. Sit up straight when you counter."
  ],
  "opening_sells": [
   "I have {qty} {good} and you have a hopeful look. {offer} each, poppet.",
   "{qty} {good}, {offer} apiece. They're worth more, but so was my second husband.",
   "Grandmother Vex is selling {good}. {qty} at {offer} each, and no, there is no discount for dimples.",
   "{offer} each for {qty} {good}. I carried them here on a bad hip, so think before you insult me.",
   "You need {good}. I can tell by the shop. {qty} of them at {offer} each."
  ],
  "insulted": [
   "Ha! Do I look freshly fallen off the turnip cart? {offer}.",
   "Outrageous. I've been insulted in nicer towns than this. Still {offer}.",
   "My dear, {ask} is not a price. It is a dare. {offer}.",
   "I have knitting needles older than you, and sharper. {offer}.",
   "Say {ask} again, slower, so I can enjoy how wrong it is. {offer}."
  ],
  "firm": [
   "Mm. No. But I'll give you {offer}, since you asked so prettily.",
   "Too {high}, poppet. {offer}, and that's my hip talking.",
   "{offer}. I moved. Mark the date.",
   "You'll have to do better than {ask}. I'm at {offer}.",
   "A smidge. That's all you get. {offer}."
  ],
  "conceding": [
   "Mm. Closer. {offer}, and my purse is complaining.",
   "You're circling the number. Circle faster. {offer}.",
   "There's a brain in there after all. {offer}.",
   "Oh, very well. {offer}. Don't look so pleased.",
   "{offer}. You remind me of my first husband. He didn't win either, but he came close."
  ],
  "tempted": [
   "Hm. Almost worth shaking on. Almost. {offer}.",
   "Now that is a wicked little number. I'm at {offer} and I don't like how much I like yours.",
   "{ask}... Don't tell anyone Grandmother Vex hesitated. {offer}.",
   "You're very nearly being sensible. {offer}.",
   "I could say yes to something a whisker from that. {offer}, poppet."
  ],
  "delighted": [
   "Done. You haggle like a woman twice your age. That is the highest thing I say.",
   "Deal at {offer}. I'd pinch your cheek but I respect you now.",
   "Agreed. Tell no one I enjoyed that.",
   "There. Was that so hard? Yes. Good. It should be.",
   "Sold and settled. I shall knit you something ugly in gratitude."
  ],
  "walking": [
   "That's quite enough. I have a hip to rest and better stalls to frighten.",
   "No, poppet. Vex walks. Slowly, but she walks.",
   "I've wasted better mornings on worse people, but not many.",
   "Keep it, then. I'll be telling the whole road about this.",
   "My patience died before my husbands did. Good day."
  ],
  "remembering": {
   "hard": [
    "Oh, it's you. {when} you drove a hard bargain, and I've thought about it at night. I'll skip the nonsense today.",
    "The sharp one. {when} still stings, poppet. I've brought a more honest opening and a grudge."
   ],
   "soft": [
    "Ah, the soft touch from {when}. Lovely to see you again, my dear. Lovely.",
    "{when} you folded like wet laundry. I've been looking forward to this all week."
   ],
   "you_walked": [
    "You walked out on me {when}. On ME. I've come back with a better offer, and you will not mention this to anyone.",
    "Nobody has left Grandmother Vex mid-haggle since the second husband. {when} is forgiven. Mostly."
   ],
   "they_walked": [
    "I stormed off {when}, and I was right to. I have a touch less patience today, so behave."
   ],
   "fair": [
    "You were fair with me {when}. I distrust it, but here I am.",
    "Back to the stall with the honest eyes. {when} went well enough. Don't ruin it."
   ]
  },
  "last_word": [
   "That is my last word, and I have a great many words.",
   "Not a copper {more}. Vex has spoken.",
   "I'm done moving. My hip agrees."
  ],
  "waved_off": [
   "Suit yourself, poppet. Vex doesn't beg.",
   "No? Then I shall take my business and my opinions elsewhere.",
   "Hmph. Your loss, and I shall say so loudly.",
   "Very well. I have other stalls to disappoint."
  ]
 },
 "alms": {
  "opening_buys": [
   "Peace be on your stall. The abbey needs {qty} {good}, and the poor box allows {offer} each.",
   "Forgive the intrusion. Brother Alms hopes to buy {qty} {good} at {offer} apiece, if that is not unkind.",
   "The brothers sent me for {qty} {good}. They also sent {offer} each, counted twice.",
   "I ask only a kind price. Shall we begin at {offer} each for {qty} {good}?",
   "Bless this fine {good}. The abbey can offer {offer} apiece for {qty}, and a mention at evening prayer."
  ],
  "opening_sells": [
   "Peace be on your stall. The abbey has {qty} {good} to spare, at {offer} each for the roof fund.",
   "The abbey has more {good} than it needs. {qty} of them, {offer} apiece, with our blessing.",
   "Forgive me, I must name a price. {offer} each for {qty} {good}. I feel terrible already.",
   "{qty} {good}, looked after by quiet men. The abbey asks {offer} each.",
   "Brother Alms offers {qty} {good} at {offer} apiece. Every copper mends a little of the chapel roof."
  ],
  "insulted": [
   "Oh. Oh dear. I shall pray for whoever taught you that number. {offer}.",
   "{ask}? Forgive me, I must sit down. The abbey can still offer {offer}.",
   "I am not angry. I am only sad, which is worse. {offer}.",
   "The poor box wept a little. It is still {offer}, I'm afraid.",
   "Brother Alms forgives you. The abbot would not. {offer}."
  ],
  "firm": [
   "I wish I could. Truly. The abbey can come {up} to {offer}.",
   "That is too {high} for the poor box, friend. {offer}.",
   "{offer}. I moved a little and asked forgiveness for it.",
   "Not {ask}, I'm sorry. But {offer}, gladly.",
   "The brothers gave me strict instructions and soft shoes. {offer}."
  ],
  "conceding": [
   "Bless you, that helps. {offer}.",
   "We draw nearer. It is like vespers, but with numbers. {offer}.",
   "A kind step. Let me answer it: {offer}.",
   "{offer}. The abbot will frown, but he frowns at everything.",
   "You are generous. I shall be generous back: {offer}."
  ],
  "tempted": [
   "Oh, that is very nearly a kind price. {offer}.",
   "I confess I am tempted, and I am not supposed to be. {offer}.",
   "{ask}... I shall have to mention this in confession. {offer}.",
   "My heart says yes. The poor box says nearly. {offer}.",
   "That is so close I can hear the bells. {offer}."
  ],
  "delighted": [
   "A kind price! The brothers will sing for you. Badly, but with feeling.",
   "Agreed at {offer}. You will be mentioned at evening prayer, by name.",
   "Bless you. That is a deal, and a good deed besides.",
   "Done, and gently done. Please, take some honey.",
   "The abbey thanks you. I thank you. The bees are indifferent, but they are bees."
  ],
  "walking": [
   "I must go, friend. Not in anger. I am simply out of ways to ask nicely.",
   "The bells are calling and my patience has gone ahead of me. Peace on your stall.",
   "Forgive me. I cannot spend the abbey's whole afternoon. Go well.",
   "I shall leave you with a blessing and take my purse home.",
   "This is where I bow out. I will pray for your prices."
  ],
  "remembering": {
   "hard": [
    "I remember you, friend. {when} you bargained so well the abbot asked your name. I will begin nearer the truth today.",
    "{when} you were sharp with a poor monk. I admired it. I shall not bother with a low opening."
   ],
   "soft": [
    "Ah, the kind stall. {when} you were so generous the brothers still talk of it. I hope the mood has lasted.",
    "You were gentle with us {when}. I have come back to be gently treated again."
   ],
   "you_walked": [
    "You left {when} before we could agree. I blamed myself. I have brought a kinder opening.",
    "{when} you walked away, and I prayed on it. Shall we start a little closer?"
   ],
   "they_walked": [
    "I am ashamed of how I left {when}. I fear I have a little less patience today, but more honey."
   ],
   "fair": [
    "A fair dealer, I remember. {when} did the abbey good.",
    "Peace, friend. {when} we parted happy, and I have been hoping to do it again."
   ]
  },
  "last_word": [
   "That is all the poor box holds.",
   "I can go no further, and I am sorry for it.",
   "This is my last word, said kindly."
  ],
  "waved_off": [
   "Of course. Peace be on your stall.",
   "I understand. Go well, friend.",
   "No matter. I shall try the next stall, and pray for this one.",
   "As you wish. The honey is still yours, if you want it."
  ]
 }
};
