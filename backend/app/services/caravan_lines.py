"""What the five caravan visitors say (services/caravan.py picks and fills).

One voice per visitor, one bank per mood, at least eight lines in each, so a
term of daily haggles does not repeat itself much. The lines are the tells:
a player who listens can hear how close an ask is to the visitor's limit.

Placeholders (every line is written to read correctly whether the visitor is
buying from the player or selling to them):

  {offer}  the visitor's price per unit, as it now stands (the deal price in
           the `delighted` bank)
  {ask}    the price the player just named
  {good}   the good, lower case          {qty}   the lot size
  {more}   "more" when they buy, "less" when they sell   ("not a copper {more}")
  {up}     "up" / "down"                                 ("I can come {up} to")
  {high}   "high" / "low"   (what the player's ask is, to them)
  {when}   "yesterday", "last week", ... (the `remembering` bank only)

Contract the service and the old screens rely on: every line in `opening_*`,
`insulted`, `firm`, `conceding` and `tempted` names {offer}, so the number on
the table is always in the visitor's mouth.
"""
from __future__ import annotations

import random
import re

MOODS = ("opening", "insulted", "tempted", "conceding", "firm", "delighted",
         "walking", "remembering")

# Banks that must name the standing offer (see the contract above).
OFFER_BANKS = ("opening_buys", "opening_sells", "insulted", "firm", "conceding", "tempted")

MEMORY_KINDS = ("hard", "soft", "you_walked", "they_walked", "fair")

# One line each: who they are at the table. Shown to the player (it is the
# public half of the concession model) and handed to the model as the voice.
BLURBS = {
    "mirela": "Proud and theatrical. Sweetening goes a long way with her; stubbornness does not.",
    "tam": "Easygoing and generous with ground. Hard to offend, happy to talk all day.",
    "sable": "Always in a hurry. Meet her quickly and she moves fast; dawdle and she is gone.",
    "vex": "Opens hard and gives ground slowly. Respects a firm hand, distrusts sweetness.",
    "alms": "Endlessly patient and gentle. Kindness moves him; stubbornness only saddens him.",
}

VOICES = {
    "mirela": ("Mirela of the Dune Caravan: proud, theatrical, speaks of herself in the third "
               "person, desert and camel imagery, generous with compliments to herself."),
    "tam": ("Old Tam the Peddler: folksy, rambling, kindly; a mule called Clementine, bad "
            "knees, a late wife with opinions, has traded since before your granddad."),
    "sable": ("Sable the Spice Runner: terse, dry, always in a hurry; short clipped "
              "sentences, never says a thing twice, watches the sun and the tide."),
    "vex": ("Grandmother Vex: sharp-tongued old woman, endearments used as weapons "
            "(poppet, my dear), knitting needles, a bad hip, three buried husbands."),
    "alms": ("Brother Alms of the Abbey: gentle, apologetic monk; the poor box, the "
             "brothers, bees and honey, evening prayer; guilt delivered kindly."),
}

LINES: dict[str, dict] = {
    # ---------------------------------------------------------------- Mirela
    "mirela": {
        "opening_buys": [
            "Mirela has crossed three deserts and smelled your {good} from the second one. {offer} each for {qty}.",
            "Mirela wants {qty} {good}. Mirela offers {offer} apiece. The camels are witnesses.",
            "Ah, {good}. Mirela will pay {offer} each for {qty}, and she is already being generous.",
            "The Dune Caravan requires {qty} {good}. Mirela opens at {offer} each. Try to look grateful.",
            "Mirela does not browse. Mirela buys. {qty} {good}, {offer} a piece.",
            "You have {good}. Mirela has silver and a schedule. {offer} each for {qty}.",
            "Mirela saw your {good} and stopped an entire caravan. {offer} each for {qty}. You are welcome.",
            "{offer} each for {qty} {good}. Mirela has paid less to kings.",
        ],
        "opening_sells": [
            "Mirela carries {good} across the dunes so that you need not. {qty} of them, {offer} each.",
            "{qty} {good}, carried by camel and blessed by sandstorm. Mirela asks {offer} apiece.",
            "Mirela has {qty} {good} and no wish to carry them home. {offer} each, and that is a gift.",
            "Behold, {good}. Mirela parts with {qty} at {offer} each, and only because she likes your stall.",
            "The Dune Caravan offers {qty} {good}. Mirela names {offer} apiece. Gasp if you must.",
            "Mirela does not peddle. Mirela bestows. {qty} {good} at {offer} each.",
            "{qty} {good} that have seen more of the world than you have. {offer} each.",
            "Mirela sells {good} to people she respects. {qty} for {offer} apiece. Be respectable.",
        ],
        "insulted": [
            "Mirela has been robbed by bandits with better manners. It is still {offer}.",
            "{ask}? Mirela will pretend the wind said that. {offer}.",
            "For {ask}, Mirela expects the {good} to sing. {offer}, as before.",
            "The camels laughed. Camels do not laugh. {offer}.",
            "Mirela came for trade, not for comedy. {offer} stands.",
            "You say {ask} with a straight face. Mirela admires the face. {offer}.",
            "Mirela has heard that number before, from a man who is now a cautionary tale. {offer}.",
            "{ask}. Mirela will tell that one at the next oasis. Her offer is {offer} and it has not moved.",
        ],
        "firm": [
            "Too {high}. Mirela moves a little, because she is gracious: {offer}.",
            "Mirela bends like a palm, not like a reed. {offer}.",
            "{ask} is a mirage. {offer} is water. Choose.",
            "Mirela can come {up} to {offer}. Notice how little that was.",
            "You are far away still. Mirela takes one step: {offer}.",
            "Mirela's purse has opinions and they are firm. {offer}.",
            "{offer}. Mirela gives ground the way dunes do, slowly and only when she wishes.",
            "That is still too {high} for Mirela. {offer}, and a look of mild disappointment.",
        ],
        "conceding": [
            "Now you speak a language Mirela knows. {offer}.",
            "Closer. Mirela comes {up} to {offer} and feels the camels judging her.",
            "Mirela is moved. Slightly. {offer}.",
            "Very well, a real step: {offer}.",
            "You bargain like someone raised properly. {offer}.",
            "Mirela can see the deal from here. {offer}.",
            "{offer}. Mirela is practically a charity today.",
            "The gap shrinks. Mirela likes a shrinking gap. {offer}.",
        ],
        "tempted": [
            "Oh, that is a number Mirela could love. {offer} now, and she is thinking hard.",
            "Mirela's hand twitched toward her purse. You saw nothing. {offer}.",
            "{ask}... Mirela should not be smiling. {offer}, and we are nearly family.",
            "You are very close to making Mirela happy. {offer}.",
            "Mirela is tempted, and Mirela is never tempted before noon. {offer}.",
            "That is almost a deal and you know it. {offer}.",
            "Mirela could say yes to something very near that. {offer}.",
            "The camels are leaning in. So is Mirela. {offer}.",
        ],
        "delighted": [
            "Done! Mirela shakes your hand and counts her fingers after. A compliment.",
            "A deal at {offer}. Mirela will speak well of you in at least two deserts.",
            "Mirela accepts. Somewhere a camel sighs with relief.",
            "{offer} it is. You haggle like a dune cat. Mirela approves.",
            "Agreed. Mirela will remember this stall when the wind turns.",
            "Mirela is satisfied, which is rarer than rain. Load the camels.",
            "Sealed. Mirela has had worse arguments with better people. That is praise.",
            "It is done. Mirela leaves richer in stories, the only wealth that travels light.",
        ],
        "walking": [
            "Mirela has dunes to cross and patience to save. Farewell.",
            "Enough. Mirela does not haggle past sunset, and you have made it feel like sunset.",
            "The caravan moves on. Mirela wishes you customers with shorter memories.",
            "Mirela walks. The camels were ready an hour ago.",
            "No deal. Mirela leaves you with your principles. May they keep you warm.",
            "Mirela has been patient. Witnesses will confirm it. Goodbye.",
            "There is a town past the next ridge that knows what things are worth. Mirela goes there.",
            "Mirela folds her tent. Not angrily. Just thoroughly.",
        ],
        "remembering": {
            "hard": [
                "You again. {when} you out-haggled Mirela, and Mirela does not forget arithmetic. No theatre today.",
                "Mirela remembers {when}. The camels still speak of it. She will open honestly this time.",
            ],
            "soft": [
                "Ah, the generous one from {when}. Mirela has been looking forward to this.",
                "Mirela remembers you fondly. {when} you barely argued. Let us see if that was a habit.",
            ],
            "you_walked": [
                "{when} you turned your back on Mirela. Mirela noticed. Mirela returned anyway, which is practically an apology.",
                "You walked away {when}. Mirela respects legs. Today she brings a better beginning.",
            ],
            "they_walked": [
                "{when} Mirela left in the middle of your sentence. She has a little less patience today, so finish it quickly.",
            ],
            "fair": [
                "Mirela remembers a fair deal {when}. She has come back for another.",
                "The stall with the honest scales. {when} went well. Mirela is in a good mood, by her standards.",
            ],
        },
        "last_word": [
            "That is Mirela's last word.",
            "Mirela has finished moving.",
            "The dune stops here.",
        ],
        "waved_off": [
            "As you wish. Mirela's silver travels on.",
            "No? Mirela shrugs in three languages.",
            "Then the camels and Mirela take their leave.",
            "Mirela accepts your no with grace and a small sniff.",
        ],
    },
    # ------------------------------------------------------------------- Tam
    "tam": {
        "opening_buys": [
            "Old Tam's been buying {good} since before your granddad had teeth. {offer} each for {qty}, how's that sit?",
            "Well now. {qty} {good} would fit nicely on the mule. I'll give {offer} apiece.",
            "Clementine's the mule. She says {offer} each for {qty} {good}. I never argue with Clementine.",
            "Don't mind me, just an old peddler after {qty} {good}. Say {offer} each to start us off.",
            "My knees say rain and my purse says {offer} each. {qty} {good}, if you can spare them.",
            "I'll be honest, which is bad for business. I want {qty} {good} and I'm opening at {offer}.",
            "Nice {good}. Reminds me of some I bought in a flood year. {offer} each for {qty}?",
            "{qty} {good}, {offer} a piece. That's my opening, and openings are meant to be argued with.",
        ],
        "opening_sells": [
            "Got {qty} {good} in the cart that'd suit you. {offer} each, and I'll throw in the story of where they came from.",
            "Old Tam's selling {good} today. {qty} of them at {offer} apiece, before the mule eats them.",
            "Clementine carried these {good} over two hills and wants it known. {offer} each for {qty}.",
            "You look like someone who needs {qty} {good}. I look like someone who has them. {offer} each.",
            "{qty} {good}, barely travelled. Call it {offer} apiece to begin with.",
            "I'd give them away if my late wife weren't watching from above. {offer} each for {qty} {good}.",
            "Here's the pitch: {qty} {good}, {offer} each. Here's the truth: I expect you to argue.",
            "Fresh off the cart. {qty} {good} at {offer} apiece, and that's with the friendly discount.",
        ],
        "insulted": [
            "Ho! {ask}? I've been kicked by the mule and it hurt less. Still {offer}.",
            "Now, I'm old, but I'm not that old. {offer}, same as before.",
            "My late wife would've laughed you out of the yard. Kindly, mind. {offer}.",
            "{ask}. I'll just let that one sit there and think about what it's done. {offer}.",
            "Clementine's ears went flat, and she's a good judge. {offer}.",
            "That number's from some other market, friend. Some other century, maybe. {offer}.",
            "I heard a price like that once. The fella who said it is still standing there. {offer}.",
            "Easy now. We're haggling, not robbing a coach. {offer}.",
        ],
        "firm": [
            "Bit {high} for these old bones. I can come {up} to {offer}.",
            "Tell you what, {offer}. That's me stretching, and I don't stretch far these days.",
            "Hmm. No. But I'll shuffle {up} to {offer} for the conversation.",
            "{ask}'s a touch {high}. Let's say {offer} and keep being friends.",
            "I can do {offer}. Any {more} and Clementine goes without oats.",
            "You're a ways off yet. {offer}, and that's a real move for a peddler.",
            "My knees can't climb that far. {offer}.",
            "Not at {ask}, no. But {offer}'s on the table, next to my hat.",
        ],
        "conceding": [
            "There, now we're getting somewhere. {offer}.",
            "You're wearing me down, and I've been worn down by experts. {offer}.",
            "Ah, go on then. {offer}.",
            "That's a neighbourly step. Here's mine: {offer}.",
            "Closer and closer, like a mule to a carrot. {offer}.",
            "I can feel a handshake coming on. {offer}.",
            "{offer}. Don't tell the other peddlers I went this easy.",
            "Fair's fair. You moved, I move. {offer}.",
        ],
        "tempted": [
            "Oh, now. That's a number a man could shake on. I'm at {offer} and wobbling.",
            "You've nearly got me. {offer}, and I'm only holding out from habit.",
            "{ask}... Clementine just nodded. Traitor. {offer}.",
            "That's close enough to smell. {offer}.",
            "I shouldn't say this, but you're right about where I'd like to be. {offer}.",
            "My late wife always said take the good price before it leaves. {offer}, nearly there.",
            "Well, that's hardly unreasonable at all. {offer}.",
            "A little nudge and we're done, friend. {offer}.",
        ],
        "delighted": [
            "Done! Put it there. Mind the grip, it's the arthritis.",
            "Shook on at {offer}. That's as good as ink, and cheaper.",
            "A fine deal. Clementine will hear all about it, whether she likes it or not.",
            "There we are. Everybody's a little happy, and that's the best kind of happy.",
            "Sold, settled and square. You've a gift for this.",
            "Deal. I'll be telling this one at the next three villages.",
            "{offer} it is. My late wife would've liked you.",
            "Well haggled. I'm richer for the company, at any rate.",
        ],
        "walking": [
            "Well, I tried. Clementine and I'll be getting on.",
            "No hard feelings. My feet just want to be somewhere the prices are.",
            "That's my patience gone, and I had a fair bit when I got here. Be well.",
            "I'll leave you to it. There's a village over the hill with softer hearts.",
            "Can't be done today, friend. The road's calling, and it's less stubborn than you.",
            "Old Tam knows when a cart's stuck. Good day to you.",
            "I'd stay and argue, but the mule's bored. So long.",
            "We'll call that a draw and I'll call that a day.",
        ],
        "remembering": {
            "hard": [
                "I remember you! {when} you talked me out of my boots, near enough. I'll save us both the dancing.",
                "Clementine still gives me looks about {when}. I'll start nearer the mark this time.",
            ],
            "soft": [
                "Ah, my favourite stall. {when} you were kindness itself. Let's see how kind you're feeling.",
                "You went easy on an old man {when}. I'd be a fool not to try my luck again.",
            ],
            "you_walked": [
                "You walked off on me {when}, and fair enough. I've brought a better opening and a clean hat.",
                "We didn't finish our chat {when}. I'll begin a bit friendlier, how's that?",
            ],
            "they_walked": [
                "I left in a huff {when}, and my knees regretted every step. Bit less patience in the tank today, mind.",
            ],
            "fair": [
                "Good to see you. {when} was a square deal, and I don't forget a square deal.",
                "Back again, like a bad penny with a mule. {when} went nicely, so here I am.",
            ],
        },
        "last_word": [
            "That's as far as the cart goes.",
            "And that's my last word, on my late wife's good name.",
            "I've no more moving left in me.",
        ],
        "waved_off": [
            "Fair enough. Another day, another stall.",
            "No harm done. Mind how you go.",
            "Right you are. Clementine, we're leaving.",
            "Suit yourself, friend. The offer was honest.",
        ],
    },
    # ----------------------------------------------------------------- Sable
    "sable": {
        "opening_buys": [
            "{qty} {good}. {offer} each. I have a tide to catch.",
            "Sable buys {good}. {qty} of them, {offer} apiece. Quick, now.",
            "{offer} each for {qty} {good}. Sable does not say it twice.",
            "You have {good}. I have coin and no time. {offer} each, {qty}.",
            "Short version: {qty} {good}, {offer} a piece. There is no long version.",
            "I was told this stall is fast. {offer} each for {qty} {good}. Prove it.",
            "{qty} {good}. {offer}. Counter or shake.",
            "Sable is passing through. {offer} each for {qty} {good}, while I am still passing.",
        ],
        "opening_sells": [
            "{qty} {good}. {offer} each. They smell of cardamom. No extra charge.",
            "Sable sells {good} today. {qty} at {offer} apiece. Decide quickly.",
            "{offer} each for {qty} {good}. The price of speed is included.",
            "I ran these {good} past two toll gates. {qty} of them, {offer} each.",
            "{qty} {good}, {offer} a piece. Ask where they came from and the price changes.",
            "Fast goods, fast deal. {qty} {good} at {offer}.",
            "Sable has {qty} {good} and a horse that hates standing. {offer} each.",
            "{offer} each. {qty} {good}. You have until I finish this fig.",
        ],
        "insulted": [
            "No. {offer}.",
            "{ask}. Funny. I do not have time for funny. {offer}.",
            "Sable heard that. Sable is ignoring that. {offer}.",
            "You are spending my time like it is yours. {offer}.",
            "Wrong direction. {offer}.",
            "I have outrun customs men with better offers. {offer}.",
            "That number cost you. Still {offer}.",
            "Try again, and try shorter. {offer}.",
        ],
        "firm": [
            "Too {high}. {offer}.",
            "{offer}. That was me moving. Blink and you missed it.",
            "I can go {up} to {offer}. The clock is running.",
            "Not {ask}. {offer}.",
            "A small step, because I am in a hurry: {offer}.",
            "{offer}. Meet me faster.",
            "You are slow and far away. {offer}.",
            "Sable moves a little. {offer}. Your turn, and hurry.",
        ],
        "conceding": [
            "Better. {offer}.",
            "Now we are moving. {offer}.",
            "Good. {offer}. Keep that pace.",
            "{offer}. See how quick this can be?",
            "A real step. Here is mine: {offer}.",
            "Closer. {offer}. Do not slow down now.",
            "{offer}. I can almost hear the handshake.",
            "Fine. {offer}. One more like that and we are done.",
        ],
        "tempted": [
            "Hm. {offer}. I am nearly late and nearly agreed.",
            "That is close. {offer}.",
            "{ask} is a number Sable could ride away with. {offer}.",
            "Almost. {offer}. Do not make me say almost twice.",
            "You are right at the edge of yes. {offer}.",
            "Sable is interested. Rare. {offer}.",
            "{offer}. Finish it.",
            "I stopped checking the sun. That is a good sign for you. {offer}.",
        ],
        "delighted": [
            "Done. Fastest deal this side of the river.",
            "{offer}. Shake. Gone.",
            "Deal. You may tell people Sable smiled. They will not believe you.",
            "Good. Clean. Quick. I will come back to this stall.",
            "Agreed. That saved me an hour, and I price my hours high.",
            "Settled. You bargain like you have somewhere to be. I respect it.",
            "Done at {offer}. A pleasure. Brief, but a pleasure.",
            "Deal. I would stay to celebrate but I have already left.",
        ],
        "walking": [
            "Out of time. Out of patience. Goodbye.",
            "No. Sable rides.",
            "This took too long. It will take no longer.",
            "The tide does not wait and neither do I.",
            "We are done. Not angrily. Just quickly.",
            "I have crossed borders in less time than this. Farewell.",
            "Sable is gone. You are talking to dust.",
            "Next town. Better clock.",
        ],
        "remembering": {
            "hard": [
                "You. {when} you were quick and expensive. I skipped the theatre this time.",
                "Sable remembers {when}. Sharp deal. I will start closer and save us both the time.",
            ],
            "soft": [
                "The easy stall from {when}. Good. I am in a hurry.",
                "You agreed fast {when}. I liked that. I will try my luck again.",
            ],
            "you_walked": [
                "You left first {when}. Nobody leaves first on Sable. Better opening today.",
                "{when} you walked. Efficient. I brought a sharper start.",
            ],
            "they_walked": [
                "{when} you wasted my morning. Shorter fuse today.",
            ],
            "fair": [
                "{when} was quick and fair. Again.",
                "I remember this stall. No trouble {when}. Let us repeat it.",
            ],
        },
        "last_word": [
            "Last number.",
            "That is it. Sable does not say it twice.",
            "Final. Decide.",
        ],
        "waved_off": [
            "Fine. Gone.",
            "Your loss. Briefly mine.",
            "No? Then I am already elsewhere.",
            "Understood. Next stall.",
        ],
    },
    # ------------------------------------------------------------------- Vex
    "vex": {
        "opening_buys": [
            "Grandmother Vex wants {qty} {good}, poppet. {offer} each, and don't make that face.",
            "I'm old, not foolish. {offer} apiece for {qty} {good}.",
            "Let's not waste my remaining years. {qty} {good}, {offer} each.",
            "I've buried three husbands and out-haggled all of them. {offer} each for {qty} {good}.",
            "Those {good} will do. {offer} apiece, {qty} of them. Sit up straight when you counter.",
            "{offer} each for {qty} {good}, my dear. I knitted that number myself.",
            "I'll take {qty} {good} off your hands at {offer} each. Consider it a kindness to you.",
            "Vex opens low. Vex always opens low. {offer} each for {qty} {good}, and now it's your move.",
        ],
        "opening_sells": [
            "I have {qty} {good} and you have a hopeful look. {offer} each, poppet.",
            "{qty} {good}, {offer} apiece. They're worth more, but so was my second husband.",
            "Grandmother Vex is selling {good}. {qty} at {offer} each, and no, there is no discount for dimples.",
            "{offer} each for {qty} {good}. I carried them here on a bad hip, so think before you insult me.",
            "You need {good}. I can tell by the shop. {qty} of them at {offer} each.",
            "Vex starts high. Vex always starts high. {qty} {good}, {offer} apiece.",
            "These {good} are better than you deserve. {offer} each for {qty}, my dear.",
            "{qty} {good}. {offer} each. The price includes my opinion of your window display.",
        ],
        "insulted": [
            "Ha! Do I look freshly fallen off the turnip cart? {offer}.",
            "Outrageous. I've been insulted in nicer towns than this. Still {offer}.",
            "My dear, {ask} is not a price. It is a dare. {offer}.",
            "I have knitting needles older than you, and sharper. {offer}.",
            "Say {ask} again, slower, so I can enjoy how wrong it is. {offer}.",
            "Vex will remember this. Vex remembers everything. {offer}.",
            "Is that the price, or are you having a turn? {offer}, poppet.",
            "I did not survive three husbands to be robbed by a child with a stall. {offer}.",
        ],
        "firm": [
            "Mm. No. But I'll give you {offer}, since you asked so prettily.",
            "Too {high}, poppet. {offer}, and that's my hip talking.",
            "{offer}. I moved. Mark the date.",
            "You'll have to do better than {ask}. I'm at {offer}.",
            "A smidge. That's all you get. {offer}.",
            "I can stretch to {offer}. I don't stretch often, at my age.",
            "{ask}? Bless you. {offer}.",
            "Vex gives a little so she can say she was reasonable. {offer}.",
        ],
        "conceding": [
            "Mm. Closer. {offer}, and my purse is complaining.",
            "You're circling the number. Circle faster. {offer}.",
            "There's a brain in there after all. {offer}.",
            "Oh, very well. {offer}. Don't look so pleased.",
            "{offer}. You remind me of my first husband. He didn't win either, but he came close.",
            "A proper step. I'll match it, grudgingly: {offer}.",
            "We might finish this before my tea goes cold. {offer}.",
            "Good. Again. {offer}.",
        ],
        "tempted": [
            "Hm. Almost worth shaking on. Almost. {offer}.",
            "Now that is a wicked little number. I'm at {offer} and I don't like how much I like yours.",
            "{ask}... Don't tell anyone Grandmother Vex hesitated. {offer}.",
            "You're very nearly being sensible. {offer}.",
            "I could say yes to something a whisker from that. {offer}, poppet.",
            "My needles have stopped clicking. That's as good as a blush. {offer}.",
            "Clever. Annoying, but clever. {offer}.",
            "Vex is tempted. Vex hates that. {offer}.",
        ],
        "delighted": [
            "Done. You haggle like a woman twice your age. That is the highest thing I say.",
            "Deal at {offer}. I'd pinch your cheek but I respect you now.",
            "Agreed. Tell no one I enjoyed that.",
            "There. Was that so hard? Yes. Good. It should be.",
            "Sold and settled. I shall knit you something ugly in gratitude.",
            "A deal. My third husband could have learned a thing from you, the fool.",
            "{offer} it is. Now straighten that window display.",
            "Shaken on. Vex is satisfied, and Vex is hard to satisfy. Ask the husbands.",
        ],
        "walking": [
            "That's quite enough. I have a hip to rest and better stalls to frighten.",
            "No, poppet. Vex walks. Slowly, but she walks.",
            "I've wasted better mornings on worse people, but not many.",
            "Keep it, then. I'll be telling the whole road about this.",
            "My patience died before my husbands did. Good day.",
            "We're finished. Mind your manners and your margins.",
            "I am leaving, and I am taking my good opinion of you with me.",
            "Hmph. Vex will remember this.",
        ],
        "remembering": {
            "hard": [
                "Oh, it's you. {when} you drove a hard bargain, and I've thought about it at night. I'll skip the nonsense today.",
                "The sharp one. {when} still stings, poppet. I've brought a more honest opening and a grudge.",
            ],
            "soft": [
                "Ah, the soft touch from {when}. Lovely to see you again, my dear. Lovely.",
                "{when} you folded like wet laundry. I've been looking forward to this all week.",
            ],
            "you_walked": [
                "You walked out on me {when}. On ME. I've come back with a better offer, and you will not mention this to anyone.",
                "Nobody has left Grandmother Vex mid-haggle since the second husband. {when} is forgiven. Mostly.",
            ],
            "they_walked": [
                "I stormed off {when}, and I was right to. I have a touch less patience today, so behave.",
            ],
            "fair": [
                "You were fair with me {when}. I distrust it, but here I am.",
                "Back to the stall with the honest eyes. {when} went well enough. Don't ruin it.",
            ],
        },
        "last_word": [
            "That is my last word, and I have a great many words.",
            "Not a copper {more}. Vex has spoken.",
            "I'm done moving. My hip agrees.",
        ],
        "waved_off": [
            "Suit yourself, poppet. Vex doesn't beg.",
            "No? Then I shall take my business and my opinions elsewhere.",
            "Hmph. Your loss, and I shall say so loudly.",
            "Very well. I have other stalls to disappoint.",
        ],
    },
    # ------------------------------------------------------------------ Alms
    "alms": {
        "opening_buys": [
            "Peace be on your stall. The abbey needs {qty} {good}, and the poor box allows {offer} each.",
            "Forgive the intrusion. Brother Alms hopes to buy {qty} {good} at {offer} apiece, if that is not unkind.",
            "The brothers sent me for {qty} {good}. They also sent {offer} each, counted twice.",
            "I ask only a kind price. Shall we begin at {offer} each for {qty} {good}?",
            "Bless this fine {good}. The abbey can offer {offer} apiece for {qty}, and a mention at evening prayer.",
            "I am told one must haggle. I apologise in advance. {offer} each for {qty} {good}?",
            "{qty} {good} would do the abbey much good. Its purse is small: {offer} each, to begin.",
            "Brother Alms brings {offer} each for {qty} {good}, and a jar of honey in case negotiations go badly.",
        ],
        "opening_sells": [
            "Peace be on your stall. The abbey has {qty} {good} to spare, at {offer} each for the roof fund.",
            "The abbey has more {good} than it needs. {qty} of them, {offer} apiece, with our blessing.",
            "Forgive me, I must name a price. {offer} each for {qty} {good}. I feel terrible already.",
            "{qty} {good}, looked after by quiet men. The abbey asks {offer} each.",
            "Brother Alms offers {qty} {good} at {offer} apiece. Every copper mends a little of the chapel roof.",
            "I am told to start high. This is as high as my conscience goes: {offer} each for {qty} {good}.",
            "The abbot says {offer} each for these {qty} {good}. The abbot has never haggled in his life.",
            "{qty} {good} for your shelves, {offer} each. I will pray over them at no charge.",
        ],
        "insulted": [
            "Oh. Oh dear. I shall pray for whoever taught you that number. {offer}.",
            "{ask}? Forgive me, I must sit down. The abbey can still offer {offer}.",
            "I am not angry. I am only sad, which is worse. {offer}.",
            "The poor box wept a little. It is still {offer}, I'm afraid.",
            "Brother Alms forgives you. The abbot would not. {offer}.",
            "That number and the abbey cannot both fit through the door. {offer}.",
            "I will pretend I did not hear that, as a kindness to us both. {offer}.",
            "Even the bees would be offended, and bees are patient. {offer}.",
        ],
        "firm": [
            "I wish I could. Truly. The abbey can come {up} to {offer}.",
            "That is too {high} for the poor box, friend. {offer}.",
            "{offer}. I moved a little and asked forgiveness for it.",
            "Not {ask}, I'm sorry. But {offer}, gladly.",
            "The brothers gave me strict instructions and soft shoes. {offer}.",
            "A small step, taken humbly: {offer}.",
            "I can manage {offer}, if the candles last another week. Not a copper {more}.",
            "You are still far from us, but the path is open. {offer}.",
        ],
        "conceding": [
            "Bless you, that helps. {offer}.",
            "We draw nearer. It is like vespers, but with numbers. {offer}.",
            "A kind step. Let me answer it: {offer}.",
            "{offer}. The abbot will frown, but he frowns at everything.",
            "You are generous. I shall be generous back: {offer}.",
            "I believe we may yet agree. {offer}.",
            "The poor box can bear {offer}. It creaked, but it can bear it.",
            "Gently now, we are nearly there. {offer}.",
        ],
        "tempted": [
            "Oh, that is very nearly a kind price. {offer}.",
            "I confess I am tempted, and I am not supposed to be. {offer}.",
            "{ask}... I shall have to mention this in confession. {offer}.",
            "My heart says yes. The poor box says nearly. {offer}.",
            "That is so close I can hear the bells. {offer}.",
            "You have found the door. One more step and we are through it. {offer}.",
            "Brother Alms would shake on something just beside that. {offer}.",
            "I am smiling. Please do not take advantage. {offer}.",
        ],
        "delighted": [
            "A kind price! The brothers will sing for you. Badly, but with feeling.",
            "Agreed at {offer}. You will be mentioned at evening prayer, by name.",
            "Bless you. That is a deal, and a good deed besides.",
            "Done, and gently done. Please, take some honey.",
            "The abbey thanks you. I thank you. The bees are indifferent, but they are bees.",
            "A fair bargain, fairly made. I shall sleep well tonight.",
            "{offer} it is. I enjoyed that far more than a monk should.",
            "We have a deal. I will light a candle for your stall.",
        ],
        "walking": [
            "I must go, friend. Not in anger. I am simply out of ways to ask nicely.",
            "The bells are calling and my patience has gone ahead of me. Peace on your stall.",
            "Forgive me. I cannot spend the abbey's whole afternoon. Go well.",
            "I shall leave you with a blessing and take my purse home.",
            "This is where I bow out. I will pray for your prices.",
            "Brother Alms has run out of patience, which surprised us both. Farewell.",
            "No deal today. I forgive us both.",
            "I am walking away now, slowly, in case you change your mind. You have not. Peace.",
        ],
        "remembering": {
            "hard": [
                "I remember you, friend. {when} you bargained so well the abbot asked your name. I will begin nearer the truth today.",
                "{when} you were sharp with a poor monk. I admired it. I shall not bother with a low opening.",
            ],
            "soft": [
                "Ah, the kind stall. {when} you were so generous the brothers still talk of it. I hope the mood has lasted.",
                "You were gentle with us {when}. I have come back to be gently treated again.",
            ],
            "you_walked": [
                "You left {when} before we could agree. I blamed myself. I have brought a kinder opening.",
                "{when} you walked away, and I prayed on it. Shall we start a little closer?",
            ],
            "they_walked": [
                "I am ashamed of how I left {when}. I fear I have a little less patience today, but more honey.",
            ],
            "fair": [
                "A fair dealer, I remember. {when} did the abbey good.",
                "Peace, friend. {when} we parted happy, and I have been hoping to do it again.",
            ],
        },
        "last_word": [
            "That is all the poor box holds.",
            "I can go no further, and I am sorry for it.",
            "This is my last word, said kindly.",
        ],
        "waved_off": [
            "Of course. Peace be on your stall.",
            "I understand. Go well, friend.",
            "No matter. I shall try the next stall, and pray for this one.",
            "As you wish. The honey is still yours, if you want it.",
        ],
    },
}


def side_words(side: str) -> dict[str, str]:
    """The little words that flip with who is buying."""
    if side == "npc_buys":
        return {"more": "more", "up": "up", "high": "high"}
    return {"more": "less", "up": "down", "high": "low"}


def bank(persona: str, mood: str, *, side: str = "npc_buys", memory: str | None = None) -> list[str]:
    """The lines one persona has for one mood. `opening` splits by side and
    `remembering` by what they remember; everything else is one list."""
    book = LINES[persona]
    if mood == "opening":
        return book["opening_buys" if side == "npc_buys" else "opening_sells"]
    if mood == "remembering":
        return book["remembering"].get(memory or "fair") or book["remembering"]["fair"]
    return book[mood]


_SENTENCE_START = re.compile(r"((?:^|[.!?]\s+))\{(\w+)\}")


def fill(template: str, **ctx) -> str:
    """Fill a line. Unknown placeholders are left out rather than raised on:
    a typo in a bank must never 500 a haggle."""
    class _Soft(dict):
        def __missing__(self, key):  # noqa: D401 - str.format_map hook
            return ""
    # A placeholder that starts a sentence ("You again. {when} you...") gets
    # its value capitalised: "Yesterday you...", not "yesterday you...".
    template = _SENTENCE_START.sub(lambda m: f"{m.group(1)}{{{m.group(2)}__cap}}", template)
    ctx = {**ctx, **{f"{k}__cap": (str(v)[:1].upper() + str(v)[1:]) for k, v in ctx.items()}}
    text = " ".join(template.format_map(_Soft(ctx)).split())
    return text[:1].upper() + text[1:]


def pick(persona: str, mood: str, rng: random.Random, *, side: str = "npc_buys",
         memory: str | None = None, used: tuple[int, ...] | list[int] = ()) -> tuple[int, str]:
    """(index, template) from the bank: never a line already said in this
    haggle while a fresh one is left."""
    lines = bank(persona, mood, side=side, memory=memory)
    fresh = [i for i in range(len(lines)) if i not in used] or list(range(len(lines)))
    i = fresh[rng.randrange(len(fresh))]
    return i, lines[i]
