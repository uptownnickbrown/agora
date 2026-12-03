/* What the townsfolk say at the counter. The server deals the customer and
   decides every sale; it also sends a line, drawn from a small bank, so by the
   third rush of a day the same sentences came round again, food jokes landed
   on fleeces and a "that cheap?" gush sat beside a purse held shut.

   This file re-voices the customer from what is PUBLIC about them and nothing
   else: who they are, what they came for, the kind of opening, the tell they
   are showing and what the shop's book remembers of them. One rule above all:
   the words, the badge and the tell must agree, because reading them is the
   game. No line is said twice in a rush, and a line heard in the last few
   rushes waits its turn. */
import { purseCue } from "./tells";
import type { ActResult, Customer, CustomerType, Standing } from "./types";
import { count, goodName, unit } from "./words";

type Kind = "food" | "soft" | "hard" | "any";
/** What sort of thing a good is, so nobody eats a fleece. */
const KIND_OF: Record<string, Exclude<Kind, "any">> = {
  bread: "food", fish: "food", flour: "food", grain: "food", herbs: "food",
  wool: "soft", cloth: "soft", garments: "soft", tapestries: "soft",
};
const kindOf = (good: string): Exclude<Kind, "any"> => KIND_OF[good] ?? "hard";

/** A line, and (optionally) the only kind of good it makes sense for, or the only purse cue it agrees with. */
type L = string | { t: string; k?: Kind; cue?: "count" | "weigh" | "jingle" | "spill" | "hidden" };
type Bank = Partial<Record<CustomerType, L[]>>;

/* Tokens: {tag} {offer} {rival} {rp} {ask} {each} {n} ("2 loaves") {one} ("a loaf") {the} ("the bread") {shop} */

const BUY: Bank = {
  regular: [
    "Morning! {n}, same as always.", "Just {the} today, thanks. {tag}, is it?", "{n}, please. No need to wrap it.",
    "I was passing and thought of you. {n}.", "There it is. {n}, and I will be on my way.", "You open, me buying. All is right with the street. {n}.",
    { t: "Smells like a good day. I will have {the}.", k: "food" }, { t: "That will do nicely for supper. {n}.", k: "food" },
    { t: "Feels sturdy. {n}, please.", k: "hard" }, { t: "Soft as anything. {n}, please.", k: "soft" },
    { t: "I have the coins counted. {tag}, yes?", cue: "count" }, { t: "{tag}? I can stretch to that. Just.", cue: "count" },
    { t: "{tag}. Hm. Yes, all right.", cue: "weigh" }, { t: "No need to tell me the price. {n}.", cue: "spill" }, { t: "I have been saving up to spend. {n}!", cue: "jingle" },
  ],
  thrifty: [
    "Hm. {tag} for {the}? ...Fine. I counted twice.", "{tag}. I checked it against two other tags on the way here. {n}.", "I do not buy on a whim. I have thought about {the} since Tuesday.",
    "{n}. And I will want it wrapped in something I can use again.", "This is my one purchase of the week. Make it a good {one}.",
    { t: "My purse says yes. Barely. {n}, please.", cue: "count" }, { t: "I have exactly enough. Let us not make a fuss.", cue: "count" },
    { t: "{tag}... I am doing the sum. The sum says yes.", cue: "weigh" }, { t: "A good week at the stall, so I am treating myself. {n}.", cue: "jingle" },
    { t: "I came into a little money. Do not look so surprised. {n}.", cue: "spill" },
  ],
  flush: [
    "Splendid! I will take {n}.", "Do not wrap it, I shall carry it proudly. {n}, please.", "Money is for spending. Ring me up.",
    "I saw {the} from the street and simply stopped walking.", "{n}. And do tell me who made it.", "My friends will ask where I found this. I may even tell them.",
    { t: "I did not look at the tag. I rarely do.", cue: "spill" }, { t: "Is that the price or the street number? Either way. {n}.", cue: "spill" },
    { t: "{tag}? Hm. One does have a budget, you know.", cue: "count" }, { t: "{tag}. Let me see what I have with me today.", cue: "weigh" },
    { t: "I may pick up a second thing while I am here. {n} to begin.", cue: "jingle" },
  ],
  shopper: [
    "I looked around, and yours is the one. {n}, please.", "Good tag. I did ask three other shops, you know.", "I have priced it all over town. {tag} will do.",
    "I have walked the whole Row. {tag} is the number to beat, and nobody beat it.", "Right. I have compared. {n}.", "Your tag wins this morning. Do not let it go to your head.",
    "I keep a list of prices. You are at the top of it today. {n}.",
  ],
  caravan: [
    "The caravan needs {n}. That tag will do.", "We are on the road by noon. {n}, and no dawdling.", "A fair tag. We shall remember it.",
    "{n} for the wagons. Quick as you like.", "The road is long and {the} will not buy itself. {n}.",
  ],
};

const STEAL: Bank = {
  regular: ["Is that really the tag? I will take it before you notice!", "That is a lovely price. Do not tell me if it is a mistake.", "{tag}? For {the}? Quick, before someone else sees.", "A tag like that will not last the morning. {n}, and thank you."],
  thrifty: ["Is that a typo? I am buying it before it gets fixed.", "My lucky day. {n}, and I shall tell nobody where.", "{tag}! I have waited all year to see a tag like that."],
  flush: ["That cheap? I might have paid twice that. Delightful.", "{tag}? You are being modest. {n}.", "Goodness. At that price I feel I am robbing you."],
  shopper: ["Cheapest in town by a mile. I will take it and run.", "I checked every stall. Nobody is close to {tag}. {n}."],
  caravan: ["At that tag I would have paid double. Do not change it.", "{tag}? The caravan thanks you for your generosity. {n}."],
};

const OFFER: Bank = {
  regular: ["{tag}? That is a bit rich for me. How about {offer}?", "I was thinking {offer} for {the}. Meet me there?", "Come now, {offer} and we are both home early.", "{offer}, and I will say nice things about you at the well.", "Could it be {offer}? I ask as a neighbour.", "I have {offer} and a friendly face. Is that enough?"],
  thrifty: ["{tag}?! I will give you {offer} and a polite nod.", "My whole purse says {offer}. It is a small purse.", "{offer}. And I will tell the neighbours how kind you are.", "I never pay the first price. {offer}.", "{offer}, and I carry it home myself. No wrapping.", "Round it down to {offer} and we shall say no more."],
  flush: ["Slightly steep, but I like you. {offer}?", "I do not usually haggle. Today I am making an exception. {offer}.", "Humour me. {offer}?", "{offer}. I am told one is supposed to ask."],
  shopper: ["Others have it for less. {offer}?", "{offer} is what it is worth on this street today. I have checked."],
  caravan: ["For {n}? Surely we get a trader's price. {offer} each.", "We buy in bulk and we are tough. {offer} each, and you keep the dust.", "{offer} each. My drivers will sing about it. Or sulk. Your choice.", "{offer} each, and the caravan remembers a friend."],
};

const RIVAL: Bank = {
  shopper: ["{rival} has it for {rp}. Can you do that?", "I could walk to {rival}, you know. {rp}, they said.", "{rival} says {rp}. Your move, shopkeeper.", "It is {rp} at {rival}. I would sooner buy here, if the price is the same.", "{rp} down the Row at {rival}. Match it and I stay.", "I have {rival}'s price in my head: {rp}. Yours is {tag}. You see my trouble."],
};

const WALK: Bank = {
  regular: [
    "Oh. That is more than I planned. Maybe another day.", "I will think on it. (I will not think on it.)", "{tag}? Not this week, I am afraid.", "Ah. I only brought so much. Next time.",
    "That tag and I are not going to get along.", "Hm. I will wait for it to come down.", "A bit steep for a {day}. Good luck with it.", "I wanted {the}. I did not want it {tag} much.",
    "Lovely {thing}. Lovely tag for somebody else.", "I shall come back when my purse is feeling braver.",
  ],
  thrifty: [
    "{tag}?! I would sooner eat the sign. Good day.", "Ha! No. Goodbye.", "{tag}. I see. I shall keep my coppers warm a while longer.", "I can read, and I can count, and the two do not agree. Good day.",
    "For {tag} I would want it gift-wrapped and carried home.", "No. And I shall be telling people it was {tag}.", "{tag}! My grandmother would turn in her grave, and she is not even dead.", "I will be back when that tag has had a good long think.",
    "Not at {tag}. Not at a good deal under it, either.",
  ],
  flush: [
    "Not for that. Even I have standards.", "I do not mind paying, I mind paying too much. Good day.", "{tag}? I admire the confidence. Good day.", "I have money, not amnesia. I know what {the} costs.",
    "A little rich, even for me. And I am quite rich.", "One likes to be charged well. Not that well.", "I shall spend it somewhere that tries a little less hard.", "Charming shop. Ambitious tag.",
  ],
  shopper: [
    "Not when it is cheaper elsewhere. Good day.", "{tag}? I have seen better this morning. Good day.", "I did the rounds first. You are the dearest on my list.", "No need to haggle. The stall down the way already won.",
    "I keep a list. You are at the bottom of it today.", "It is the same {thing} down the Row for less. I checked twice.", "I only buy from the best tag. Today that is not you.", "I will take my list elsewhere.",
  ],
  caravan: ["The caravan does not pay that. We will find another stall.", "At {tag} the wagons roll past. Farewell.", "Too rich for the road. We ride on.", "{tag} each? Not with this many mouths on the wagons."],
};

const HAPPY: Bank = {
  regular: ["Lovely. See you tomorrow!", "A pleasure doing business.", "That is me sorted. Thank you!", "Just what I came for.", "Thank you kindly. Mind the till.", "Good. I will tell the others you are open.", { t: "That is supper sorted.", k: "food" }],
  thrifty: ["I suppose that was fair. Do not tell anyone.", "Hm. Good value. Good day.", "A fair price, fairly paid. I shall allow myself a small smile.", "I will make it last."],
  flush: ["Marvellous. Keep the shine on that counter.", "Worth every copper.", "Delightful. I shall be back with friends.", "Exactly what I wanted, and no fuss. Bravo."],
  shopper: ["You win this round. I will be back.", "Fair is fair. Thank you.", "Best tag of the morning. Well done.", "I shall cross you off my list. The good list."],
  caravan: ["Done. The wagons will say good things.", "A deal. Load it up.", "Good. We roll at noon."],
};

const STOLE: Bank = {
  regular: ["Ha! You might want to look at that tag again.", "Bargain of the week!", "I would have gone higher, you know. Thank you!"],
  thrifty: ["I am telling EVERYONE.", "Oh, I am framing this receipt.", "Even I would have paid more than that."],
  flush: ["I would have paid more. You know that, yes?", "You undersell yourself, friend.", "A tag that modest is practically a gift."],
  shopper: ["Cheapest in town and it is not close.", "I will be bringing my cousins."],
  caravan: ["Do not change a thing. We will be back with a bigger wagon."],
};

const GRUMBLE: Bank = {
  regular: ["Well, that is that. Sold.", "A little less than you hoped, a little more than I wanted.", "We got there. Thank you."],
  thrifty: ["A bargain at last. I will say it was my idea.", "You drive a gentle bargain.", "Every copper saved is a copper. Thank you."],
  flush: ["Splendid. See, haggling is fun.", "Settled. I do enjoy the sport."],
  shopper: ["Fine, I will buy it here. Do not make it a habit.", "Matched. You are a canny one.", "Same price, shorter walk. Sold."],
  caravan: ["Hard, but fair. Load it.", "We shook on it. That is as good as ink."],
};

const WALKED: Bank = {
  regular: ["Oh well. Another day.", "No harm done. I will look elsewhere.", "Never mind. Good luck with the rest of the morning.", { t: "I will try the baker down the road.", k: "food" }, { t: "I will see what the Market stalls have.", k: "any" }],
  thrifty: ["Too rich for me. Good day.", "I will take my coppers and my dignity.", "I knew it. Good day."],
  flush: ["Pity. I was in a spending mood.", "Not at that. Good day.", "A shame. I had my purse out and everything."],
  shopper: ["Off to {rival} it is.", "Good day. {rival} will be hearing from me.", "As I thought. {rival}, then."],
  caravan: ["We are wasting daylight. Farewell.", "The caravan moves on."],
};

const PUSH_LANDED: Bank = {
  regular: ["{ask}? Oh, go on then.", "A touch more than the tag says. Fine, it is worth it.", "{ask}. You have a nerve, and I have the coins."],
  thrifty: ["{ask}... I will allow it. Once.", "You saw me hesitate and asked anyway. {ask} it is."],
  flush: ["{ask}? Of course. I was not counting.", "Add it on. I like a shopkeeper with nerve."],
  shopper: ["{ask}. Still better than the walk across town.", "Cheeky. But yes, {ask}."],
  caravan: ["{ask} each. You know your worth. Done.", "The wagons can carry {ask}. Load it."],
};
const PUSH_MISSED: Bank = {
  regular: ["{ask}? The tag says {tag}, and {tag} is what you get.", "No, no. {tag}, like it says. And I will remember that."],
  thrifty: ["{ask}?! I can read, you know. {tag}. Not a copper more.", "The tag says {tag}. I will pay {tag}, and I will sulk about it."],
  flush: ["Ha. No. The tag will do nicely.", "I pay the tag, friend. I am rich, not silly."],
  shopper: ["{ask}? I saw the tag. {tag}, or I walk.", "Nice try. {tag}."],
  caravan: ["We read tags for a living. {tag} each.", "{tag}, as posted. Do not test the caravan."],
};
/** A refused bold push on a haggler: they knock the price a little UNDER the tag (the server's PUSH_KNOCKED). */
const PUSH_KNOCKED: Bank = {
  regular: ["{ask}? Then I will have it for {paid}, and we will call it even.", "That is a cheeky price. {paid}, and I am doing you a favour."],
  thrifty: ["{ask}?! For that I want it at {paid}. Take it or I go.", "You asked too much, so now I ask less. {paid}."],
  flush: ["Sized me up, did you? {paid}, and count yourself lucky.", "I will pay {paid} for the cheek of it."],
  shopper: ["{ask}? Across town it is less. {paid}, final.", "Now I want a deal. {paid}."],
  caravan: ["Squeeze a caravan and it squeezes back. {paid} each.", "{paid}, or the wagons roll on."],
};
const PUSH_WALKED: Bank = {
  regular: ["{ask}? When the tag says {tag}? Good day to you.", "I do not shop where the price climbs while I stand here."],
  thrifty: ["{ask}?! The cheek. I am leaving, and I am telling the neighbours.", "Well! I have never. Good DAY."],
  flush: ["I dislike being sized up. Good day.", "No. And I had such a nice purse for you."],
  shopper: ["That settles it. Off to {rival}.", "And there it is. I will buy elsewhere."],
  caravan: ["The caravan does not get squeezed. We ride on.", "Wrong wagon to try that on. Farewell."],
};
const PAIR: Bank = {
  regular: ["Two at {each}? You have talked me into it.", "Go on, I will take the pair."],
  thrifty: ["Two for less each? Now THAT is my kind of sum.", "A discount! I will take both and gloat."],
  flush: ["Two? Make it two. I shall give one away.", "The pair, yes. Wrap neither."],
  shopper: ["Two at {each} beats anyone in town. Both, please.", "That is a proper offer. Two."],
  caravan: ["More at a better price. That is how the caravan likes it."],
};
const JUST_ONE: Bank = {
  regular: ["Just the one, thanks. One is plenty.", "Kind of you, but one will do me."],
  thrifty: ["Two? I can barely justify one. Just the one.", "One. A second would only tempt me."],
  flush: ["One is all I can carry today. Just the one.", "Tempting, but no. The one."],
  shopper: ["One will do. I only came for the one.", "No need. Just the one, at the tag."],
  caravan: ["We have what we came for."],
};

/* The named townsfolk: lines only they say. A slot they have no line for falls back to their type's bank. */
type Slot = "buy" | "steal" | "offer" | "rival" | "walk" | "happy" | "stole" | "grumble" | "walked";
const FOLK: Record<string, Partial<Record<Slot, L[]>>> = {
  "Big Osk": {
    buy: ["Osk needs {n}. Osk has coins. Simple.", "Docks are shut till the tide. {n}, and make it quick.", { t: "A man who lifts crates all day eats. {n}.", k: "food" }, { t: "Is it strong? Things break near me. {n}.", k: "hard" }],
    walk: ["{tag}? Osk carries heavy things all day. Not that heavy.", "Too much. Osk goes back to the docks."], happy: ["Good. Osk will tell the lads.", "Osk is pleased. This is the face."],
  },
  Wren: {
    buy: ["The master sent me for {n}. He gave me exactly the money, I think.", "{n}, please! I am not supposed to dawdle.", "I am allowed to buy things by myself now. {n}."],
    walk: ["Oh. The master only gave me so much. Sorry!", "{tag}? I will have to go back and ask."], happy: ["Thank you! I will run all the way back.", "He will be pleased. Probably."],
  },
  "Mother Brioche": {
    buy: ["I know good work when I see it, dear. {n}.", "I have been up since four. {n}, and a kind word.", { t: "I feed half the street, and still I shop here. {n}.", k: "food" }, { t: "Flour on my apron, coins in my pocket. {n}, dear.", k: "any" }],
    walk: ["Oh, my dear. No. Not at {tag}.", "I know what things cost to make, dear, and it is not that."], happy: ["Bless you. Keep that counter clean.", "Good. Now eat something, you look thin."],
    walked: ["Another day, dear.", "I will see what the Market stalls have."],
  },
  "Dusty Col": {
    buy: ["Straight off shift. {n}, and do not mind the dust.", "Twelve hours down the pit for these coins. {n}.", "Col wants {n}. Col has earned it."],
    walk: ["{tag}? I dig for a living. I know a hole when I see one.", "Not for a miner's wage. Another day."], happy: ["Good. That is worth the climb up.", "Ta. I will shake the dust off outside."],
  },
  Finch: {
    buy: ["A song for {the}? No? Coins, then. {n}.", "I played the square all morning for this. {n}!", "{n}, and I shall put your shop in a verse."],
    offer: ["{offer}, and I will sing about you. Kindly."], walk: ["{tag}! There is no rhyme for that, and no reason.", "Alas. The purse of a minstrel is mostly air."], happy: ["Sold, to the one with the lute!", "I feel a chorus coming on."],
  },
  "Old Fennick": {
    buy: ["{tag}. I remember when it was half that. {n}, all the same.", "I have turned these coppers over all morning. {n}.", "Do not rush me. Hm. {n}."],
    offer: ["In my day it was {offer}. Let us pretend it still is."], walk: ["{tag}! In my day you got the shop for that.", "No, no, no. I will wait for sense to come back."], happy: ["Hm. Fair. I shall allow it.", "Not a robbery. Well done."],
  },
  "Little Pim": {
    buy: ["I have {tag} coppers. Exactly! Can I have {the}?", "I counted my coppers four times. It is {tag}. {n}, please!", "I saved up all week. {n}, please."],
    walk: ["That is more than I have. I counted it three times.", "Oh. I only have a little bit less than that."],
    happy: [{ t: "Thank you! I am going to eat it very slowly.", k: "food" }, { t: "Thank you! I am going to pet it very slowly.", k: "soft" }, { t: "Thank you! I am going to look at it for a very long time.", k: "hard" }, "Thank you! I did a whole shopping!"],
    walked: ["I will save up some more.", "Bye. I will come back when I am richer."],
  },
  "Nan Sorrel": {
    buy: ["Good morning, dear. {n}, when you have a moment.", "Something for the cupboard. {n}, dear.", { t: "It will go nicely with the thyme. {n}.", k: "food" }],
    offer: ["A gentle thought, dear: could it be {offer}?"], walk: ["Oh, that is a strong price, dear. Too strong for me.", "I shall brew on it. Not today."], happy: ["Lovely. Mind you drink something warm.", "Thank you, dear."],
  },
  "Father Quill": {
    buy: ["The parish has need of {n}. The parish has also counted the coins.", "Bless this shop. {n}, please.", "A modest purchase for a modest house. {n}."],
    offer: ["The Lord provides, and so should you. {offer}?"], walk: ["{tag}?! I would sooner eat the sign. Good day.", "That is a tag in need of prayer.", "The collection plate does not stretch to {tag}."], happy: ["Bless you. And your tag.", "A fair price is a small virtue. Thank you."],
  },
  "Mrs. Plumley": {
    buy: ["Oh how charming! It is all so quaint. I must have {the}!", "We have nothing like this at home. {n}!", "Is it local? Everything here is so local. {n}."],
    steal: ["Only {tag}? Back home it would be triple. I will take it!"], walk: ["Oh! I thought the country was meant to be cheap.", "{tag}? The guidebook said nothing about that."], happy: ["I shall tell everyone at home. They will not believe it.", "How perfectly quaint. Thank you!"],
  },
  "Master Aldous": {
    buy: ["A merchant knows a fair tag. {n}.", "I buy to sell on, so do not expect me to gush. {n}.", "Business first. {n}, and a receipt."],
    walk: ["I sell for a living. I know a hopeful tag when I see one.", "{tag}? I could not move it on at that. No."], happy: ["Good. Clean trade. I respect it.", "A pleasure, one merchant to another."],
  },
  "Lord Pettibone": {
    buy: ["One does not ask the price. {n}.", "My man usually does this. {n}, if you would.", "I find I rather enjoy shopping. {n}."],
    offer: ["I do not haggle. The tag is {tag}. ...Though {offer} might be amusing."], walk: ["I do not haggle, and I do not pay that. Good day.", "One has limits. One has just found them."], happy: ["Capital. Send the bill to... ah, I have paid. Capital.", "Most satisfactory."],
  },
  "Professor Inkwell": {
    buy: ["Hm? Oh, yes, {the}. Where was I? Right. Take my coins.", "I came in for something. {n}, I think. Yes.", "A fascinating tag. I shall write a paper. {n}."],
    walk: ["{tag}? That is well outside the expected range. Good day.", "My stipend disagrees with your tag."], happy: ["Excellent. Now, what did I come in for?", "Most instructive. Thank you."],
  },
  Marta: {
    buy: ["Up before the hens to get here. {n}.", "I looked at every stall on the way in. {n}.", "Fair is fair. {n}, please."],
    rival: ["Down the lane {rival} has it for {rp}. Just saying.", "{rival} wanted {rp}. I told them I would ask you first."], walk: ["Not at {tag}. I know what things fetch.", "I will keep walking. It is what the lane is for."],
    happy: ["Right. Back to the farm.", "Good. That is the errand done."], walked: ["Off to {rival} it is.", "{rival} it is, then. No hard feelings."],
  },
  "Bess Brine": {
    buy: ["I gut fish for these coins, so mind you count them right. {n}.", "{n}! And none of your looks, I washed.", "Tide is out, purse is in. {n}."],
    rival: ["{rival} asks {rp}! Are you going to let them win?", "{rp} at {rival}, and they smiled when they said it."], walk: ["{tag}?! I have thrown back better.", "Not at {tag}, my lovely."], happy: ["There. Was that so hard?", "Good. I will shout about you on the quay."],
  },
  "Master Thrum": {
    buy: ["I judge a shop by its edges. Yours are tidy. {n}.", "A weaver counts every thread and every copper. {n}.", { t: "Good hand to it. {n}.", k: "soft" }],
    rival: ["{rival} has it at {rp}. I measure twice, you see."], walk: ["{tag}? The numbers do not weave.", "I have priced it elsewhere. No."], happy: ["Neatly done.", "A tidy bit of business."],
  },
  "Auntie Clover": {
    buy: ["Now that is a fair price, honey. {n}.", "My bees would approve of {the}. {n}, dear.", "Thirty years pricing honey, and I call {tag} honest. {n}."],
    rival: ["{rival} has it for {rp}, honey. I only mention it.", "It is {rp} at {rival}, dear. A bee always knows the nearer flower."], walk: ["Bees work all summer for less than {tag}, dear.", "Too sweet a price for me, honey. Another day."],
    happy: ["Lovely. I will give the bees your regards.", "Thank you, honey."], walked: ["Never mind, dear. The garden will keep me busy.", "Off to {rival}, then. No hard feelings, honey."],
  },
  "Old Wick": {
    buy: ["Evening. Or is it morning... {n}, if you please.", "I lit forty lamps before breakfast. {n}.", "Fifty years up that ladder, and still I shop here. {n}."],
    walk: ["Too dear for a man who works by candlelight. Good night.", "{tag}... I shall sleep on it. All day, most likely."], happy: ["Much obliged. Mind the lamp by your door, it flickers.", "Good night. Or morning. One of those."],
  },
  "Meera Swift": {
    buy: ["Shh, he is asleep. {n}, quickly please.", "Every copper has a job already. This one's job is {the}. {n}.", "If it lasts, it is worth it. {n}, quietly."],
    offer: ["I have counted it twice. {offer}, and not a copper more."], walk: ["{tag}? Not with a baby to feed. Sorry.", "Too much. And now he is stirring."], happy: ["Thank you. Quietly!", "Good. That is one thing done today."],
  },
  "Lin Ochre": {
    buy: ["Oh, the colour of that! {n}.", "The light in here is lovely. {n}, please, before I start sketching.", "It is exactly the shade I wanted. {n}."],
    rival: ["{rival} has it for {rp}, though theirs is a duller shade."], walk: ["{tag} is a great deal of paint money. No.", "A lovely thing. An unlovely number."],
    happy: ["Wonderful. I shall paint it before I use it.", "Thank you! There is a smudge of blue on your counter. That was me."], walked: ["I will see what {rival} has. For the colour, you understand."],
  },
  "Kit Tolley": {
    buy: ["Morning! The farrier sent me for {n}. He said {tag} would be about right.", "{n}, please! I have to run it straight back.", "I am on an errand. {n}, and could you count the change twice?"],
    walk: ["Oh. He only gave me so much. I will have to run back and ask.", "{tag}? The farrier will have my ears."], happy: ["Thanks! I will run it straight back, honest.", "Brilliant. Is the change right? I always worry about the change."],
  },
  "Ferris Nip": {
    buy: ["Between you and me, Pepper picked this shop. {n}.", "Pepper says {tag} is fair, and Pepper is a hard judge. {n}.", "A good week for rats is a good week for me. {n}."],
    offer: ["Between you and me, Pepper thinks {offer} is generous. Do you not, Pepper?"], walk: ["Come on, Pepper. We know where we are not wanted.", "{tag}? Pepper growled. I trust the dog."],
    happy: ["Pepper approves. That is rarer than you think.", "A pleasure. Mind your cellar, by the way."], walked: ["Come on, Pepper."],
  },
  "Master Tock": {
    buy: ["Eleven minutes past. {n}, please. {tag} exactly? Good.", "I have four minutes. {n}.", "Precisely what I came for. {n}, and no dawdling."],
    offer: ["Haggling wastes time. {offer}, and we are done."], walk: ["I have spent ninety seconds here. That is quite enough.", "{tag} is imprecise. Good day."], happy: ["Done in under a minute. Admirable.", "Punctual service. I shall return, on time."],
  },
  "Sir Percival Fopp": {
    buy: ["Divine. {n}, and do wrap it beautifully.", "My mirror and I agree: {the} will suit me. {n}.", "One simply must. {n}."],
    steal: ["Only {tag}? How dreary to pay so little. I shall take it anyway."], walk: ["{tag}? Dreary. Come along, mirror.", "No. It would not go with my coat."], happy: ["Divine. Simply divine.", "I shall be seen with it everywhere."],
  },
  "Old Tam": { buy: ["Old Tam and the mule need {n}. The mule chose your shop.", "Been buying on this road forty years. {n}."], offer: ["Old Tam has bought {the} since before your granddad. {offer} each."], walk: ["Clementine says no, and I never argue with the mule."], happy: ["Good. Clementine approves."] },
  Mirela: { buy: ["Mirela does not browse. Mirela buys. {n}."], offer: ["Mirela does not argue. Mirela states: {offer} each."], walk: ["Mirela has paid less to kings."], happy: ["Mirela is content. This is rare."] },
  Sable: { buy: ["{n}. I have a tide to catch."], offer: ["{offer}. Sable does not say it twice."], walk: ["No. Sable is already gone."], happy: ["Done. Fast. Good."] },
  "Brother Alms": { buy: ["The brothers have need of {n}. And of your patience."], offer: ["Brother Alms asks only for a kind price. {offer}?"], walk: ["The brothers cannot stretch to that. Peace be with your tag."], happy: ["The brothers will sing for you. Badly, but with feeling."] },
  "Grandmother Vex": { buy: ["I have outlived three shopkeepers on this street. {n}."], offer: ["Grandmother Vex is old, not foolish. {offer} each."], walk: ["Hmph. Vex has walked away from better."], happy: ["Not bad. You remind me of nobody. That is praise."], walked: ["Hmph. Vex will remember this."] },
};

/* A face the shop knows: the hello is picked from how they feel AND from what happened last time, so the chip, the
   "last time" note and the words all say the same thing. Keyed on the note the town's book carries. */
const NOTE_KEY: [RegExp, string][] = [
  [/rang them up at the tag/i, "fair"], [/bargain/i, "treat"], [/little over the tag/i, "pushed"], [/more than they had/i, "soured"], [/walked out over/i, "stormed"],
  [/after a haggle/i, "haggled"], [/sent them away/i, "snubbed"], [/over their purse/i, "too_dear"], [/shelf bare/i, "bare"], [/two for a little less/i, "pair"],
];
const HELLO: Record<string, Partial<Record<Standing | "any", string[]>>> = {
  fair: { fond: ["Back again! The tag is the tag here, and I like that.", "My favourite shop. You never try anything clever.", "I told my sister about this place. Same as ever, please."], any: ["You were fair with me last time, so here I am again.", "Me again. The price was honest, so the walk is worth it."] },
  treat: { any: ["I got a bargain here last time. I am hoping lightning strikes twice.", "Last time I left smiling. I have come to see if it was a fluke."] },
  pushed: { wary: ["You talked me up last time. Not today."], any: ["You talked me up last time, and I paid it. I am watching you today.", "I paid over the tag here once. I liked the goods enough to come back."] },
  soured: { any: ["I remember last time. You asked for more than the tag.", "Back, against my better judgement. The tag is the price today, yes?"] },
  stormed: { any: ["I walked out of here last time. Let us both do better today.", "I nearly went elsewhere after last time. Let us see."] },
  haggled: { any: ["We haggled last time and both lived. Here I am again.", "You gave a little last time. I remember a shopkeeper who gives a little."] },
  snubbed: { any: ["You sent me off last time. I am giving you one more go.", "I was not served last time. I have not forgotten, but I am here."] },
  too_dear: { fond: ["Your tag was past my purse last time. Old friends come back anyway."], any: ["Your tag was too rich for me last time. I came to see if it has come down.", "Last time I could not pay your tag. Let us see about today."] },
  bare: { any: ["Last time your shelf was bare. I came early today.", "I walked here for nothing last time. You have some today, I see."] },
  pair: { any: ["Those two I took last time did not last. Here I am again.", "Two for a little less, last time. I liked that."] },
};
/* a memory that has been voiced once already this rush is not voiced again by the next face: they simply say hello */
const PLAIN_HELLO: Partial<Record<Standing | "any", string[]>> = {
  fond: ["There you are. My usual shop.", "I was passing, and my feet turned in by themselves.", "Do not tell the others, but this is my favourite door on the Row."],
  wary: ["Here I am again. We shall see.", "One more go. Do not make me regret the walk."],
  any: ["Me again.", "Back again. You have become a habit.", "I said I would be back, and here I am.", "Same door, same face. Good morning."],
};
const ONCE_A_RUSH = new Set(["bare", "too_dear", "snubbed", "stormed", "soured"]);
const ASK: Record<"buy" | "steal" | "offer" | "rival" | "walk", string[]> = {
  buy: ["{n}, please.", "{n}, same as before.", "Just {the} today."], steal: ["And at {tag}? {n}, quickly."],
  offer: ["Could you do {offer} today?", "Say {offer}, for a familiar face?"], rival: ["Only, {rival} has it for {rp}.", "{rival} says {rp}, mind."],
  walk: ["Still {tag}, I see. Not today, then.", "But {tag} is past me again. Another day."],
};
/* when the tag was the trouble last time and today they are buying, the hello lands on the good news */
const CAME_DOWN = ["Your tag was past my purse last time. Today it is not. {n}, please.", "Last time I could not stretch to your tag. Today I can. {n}."];

/** What the town might have noticed about the shop since they were last in: said once a rush, by the first face it suits. */
export interface Noticed {
  shop: string;
  /** a piece put out since the last rush, as the thing a passer-by would call it */
  fresh?: string | null;
  /** the building is finer than it was */
  newFront?: boolean;
  /** the last rush sold every shelf bare */
  soldOut?: boolean;
  /** rushes this shop has ever run (the name is only remarked on while the shop is new) */
  rushes?: number;
  /** faces who were already at this counter earlier today, and how it went (the town's own book only remembers across days) */
  earlier?: Record<string, { good: string; bought: boolean; two?: boolean }>;
  /** a piece raised a grade since the last rush: what a passer-by calls it, and the grade it wears now (1 Fine, 2 Gilded) */
  gilded?: { word: string; grade: number } | null;
  /** a fixture endowed on the Patrons' Wall since the last rush ("The Rosy Loaf Bench") */
  plaque?: string | null;
}
/* twice in one day: they say so */
const AGAIN_BOUGHT = ["Me again. The {last} from this morning is gone already.", "Twice in one day. Do not read anything into it.", "Back so soon, I know. You had what I wanted, so here I am."];
const AGAIN_TWO = ["Those two I took earlier? One was for a friend. Now the friend wants more."];
const AGAIN_LEFT = ["I said another day. It turns out it is still today.", "Me again. I walked the whole Row and came back.", "I left empty-handed this morning. Let us try that again."];
const PIECE_WORD: [RegExp, string][] = [
  [/^awning/, "awning"], [/^sign/, "sign"], [/^stall/, "stall cloth"], [/cat/, "cat"], [/peacock/, "peacock"], [/lantern/, "lantern"], [/bunting/, "bunting"], [/fountain/, "fountain"],
  [/bench/, "bench"], [/olive/, "olive tree"], [/window_box/, "window box"], [/doormat/, "doormat"], [/weather_vane/, "weather vane"], [/easel/, "easel"], [/cart/, "cart"], [/display/, "display stand"],
  [/banner/, "banner"], [/scales/, "scales"], [/basket/, "basket"], [/shelf/, "shelf"],
];
/** What a passer-by would call a kit piece. */
export const pieceWord = (id: string): string | null => PIECE_WORD.find(([re]) => re.test(id))?.[1] ?? null;
const NOTICE: { when: (n: Noticed) => boolean; lines: (n: Noticed) => string[] }[] = [
  { when: (n) => !!n.plaque, lines: (n) => [`I sat on ${n.plaque} this morning. Well, near it.`, `${n.plaque}. I read the brass on my way here.`, "Your name is on the town now. I saw the plaque."] },
  { when: (n) => !!n.gilded && n.gilded.grade >= 2, lines: (n) => [`A gilt ${n.gilded!.word}! ${n.shop} is coming up in the world.`, `Is that real gold on the ${n.gilded!.word}? Do not answer that.`] },
  { when: (n) => !!n.gilded, lines: (n) => [`Brass on the ${n.gilded!.word} now? Very smart.`, `The ${n.gilded!.word} has had a polish, I see. Fine work.`] },
  { when: (n) => n.fresh === "cat", lines: () => ["Is that a cat? When did you get a cat?", "I see the shop has a cat now. I approve."] },
  { when: (n) => n.fresh === "peacock", lines: () => ["A peacock. On this street. Well, well."] },
  { when: (n) => !!n.fresh, lines: (n) => [`New ${n.fresh}? Fancy.`, `I like the ${n.fresh}. It was not there last time.`, `The ${n.fresh} caught my eye from across the street.`] },
  { when: (n) => !!n.newFront, lines: () => ["The new front suits you. Very grand.", "I nearly walked past. The place has come up in the world."] },
  { when: (n) => !!n.soldOut, lines: () => ["I heard you sold out last time. I came early.", "They say your shelves were bare by the bell. I was not going to miss out twice."] },
  { when: (n) => (n.rushes ?? 9) <= 2 && !!n.shop && !/^(your shop|\S+'s( shop)?)$/i.test(n.shop.trim()), lines: (n) => [`${n.shop}. Bold name. I like it.`, `So this is ${n.shop}. I have heard the name.`] },
];

/** About two lines of the speech panel on a phone. */
const MAX_SAY = 84;
const hash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };
const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/* Lines heard lately on this device (the last few rushes), so a third rush in one sitting still sounds fresh. */
const RECENT_KEY = "a2_shopvoice";
let recent: string[] | null = null;
const readRecent = (): string[] => {
  if (recent) return recent;
  try { const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]"); recent = Array.isArray(v) ? v.filter((x) => typeof x === "string") : []; } catch { recent = []; }
  return recent!;
};
const pushRecent = (key: string) => {
  const r = readRecent().filter((x) => x !== key);
  r.push(key);
  recent = r.slice(-70);
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(recent)); } catch { /* fine */ }
};

/** The mood the counter shows: "A steal!" only when the purse cue agrees (or there is none to read). A gush beside a purse
    held shut would make the tell unreadable, so the tell wins and the badge is dropped. */
export function shownSteal(c: Customer): boolean {
  if (c.opening.kind !== "buy" || c.opening.mood !== "steal") return false;
  const cue = purseCue(c);
  return cue == null || cue === "jingle" || cue === "spill";
}

export interface Voice {
  /** the customer's opening line */
  opening(c: Customer): string;
  /** what they say as they pay or leave */
  result(c: Customer, x: ActResult, serverLine: string): string;
}

/** A voice for one rush. `seed` (the session id) keeps a resumed rush saying the same things. */
export function makeVoice(seed: string, noticed?: Noticed | null, rivalName?: (good: string) => string | null): Voice {
  const used = new Set<string>();
  const said = new Map<string, string>();
  let remarked = false, again = 0;
  const voiced = new Set<string>();
  const day = DAYS[new Date().getDay() === 0 ? 6 : new Date().getDay() - 1];

  const fill = (t: string, c: Customer, extra: Record<string, string | number> = {}) => {
    const o = c.opening, rival = o.rival?.name ?? rivalName?.(c.good_id) ?? "the Market stalls";
    const vars: Record<string, string | number> = {
      tag: c.tag, offer: o.offer ?? "", rival, rp: o.rival?.price ?? "", n: c.qty > 1 ? count(c.good_id, c.qty) : `one ${unit(c.good_id)}`, one: `a ${unit(c.good_id)}`,
      the: `the ${goodName(c.good_id).toLowerCase()}`, thing: unit(c.good_id), shop: noticed?.shop ?? "your shop", day, ...extra,
    };
    const out = t.replace(/\{(\w+)\}/g, (_m, k: string) => String(vars[k] ?? ""));
    return out.replace(/(^|[.!?]\s+)([a-z])/g, (_m, a: string, b: string) => a + b.toUpperCase()).replace(/\s{2,}/g, " ").trim();
  };

  /** the first line of a pool nobody has said this rush (and, if it can be helped, lately), in an order fixed by the seed */
  const choose = (pool: L[], c: Customer, slot: string): string | null => {
    const cue = purseCue(c), k = kindOf(c.good_id);
    const fits = pool.filter((l) => typeof l === "string" || ((!l.k || l.k === "any" || l.k === k) && (!l.cue || l.cue === cue)));
    // a line written for this cue or this kind of good is the better line when there is one
    const texts = fits.map((l) => (typeof l === "string" ? { t: l, w: 0 } : { t: l.t, w: (l.cue ? 2 : 0) + (l.k && l.k !== "any" ? 1 : 0) }));
    if (!texts.length) return null;
    const order = texts.map((x) => ({ ...x, h: hash(`${seed}:${c.i}:${slot}:${x.t}`) })).sort((a, b) => b.w - a.w || a.h - b.h);
    const lately = readRecent();
    const pick = order.find((x) => !used.has(x.t) && !lately.includes(x.t)) ?? order.find((x) => !used.has(x.t)) ?? null;
    return pick ? pick.t : null;
  };

  const speak = (c: Customer, slot: Slot | "pushLanded" | "pushMissed" | "pushWalked" | "pair" | "justOne", bank: Bank, extra?: Record<string, string | number>, server?: string): string => {
    const own = FOLK[c.name]?.[slot as Slot] ?? [];
    const typed = bank[c.type] ?? bank.regular ?? [];
    // their own words first about half the time, so a named face sounds like themselves without becoming a catchphrase
    const ownFirst = own.length > 0 && hash(`${seed}:${c.i}:${slot}:own`) % 100 < 62;
    const t = (ownFirst ? choose(own, c, slot) : null) ?? choose(typed, c, slot) ?? choose(own, c, slot);
    if (!t) return server || fill((typed[0] && (typeof typed[0] === "string" ? typed[0] : typed[0].t)) || "Good day.", c, extra);
    used.add(t); pushRecent(t);
    return fill(t, c, extra);
  };

  return {
    opening(c) {
      const key = `o${c.i}`;
      const was = said.get(key);
      if (was) return was;
      const o = c.opening;
      const slot: "buy" | "steal" | "offer" | "rival" | "walk" = o.kind === "buy" ? (shownSteal(c) ? "steal" : "buy") : o.kind;
      let line: string | null = null;
      // the town wrote this one about something it noticed (a grade, a plaque, the name over the door): it is said as sent, and it is the rush's one remark
      if (o.noticed && o.line) { remarked = true; said.set(key, o.line); return o.line; }
      const reg = c.regular && c.regular.visits > 0 ? c.regular : null;
      const buying = slot === "buy" || slot === "steal";
      if (reg) {
        // someone the shop knows: the hello comes from how they feel and what happened last, then what they want today
        const nk = NOTE_KEY.find(([re]) => re.test(reg.note ?? ""))?.[1] ?? (reg.standing === "wary" ? "soured" : "fair");
        if (nk === "too_dear" && (slot === "buy" || slot === "steal")) line = choose(CAME_DOWN, c, "came");
        else {
          // the same grievance from every regular in a row rings false: the first says it, the rest just say hello
          const stale = ONCE_A_RUSH.has(nk) && voiced.has(nk);
          voiced.add(nk);
          const hello = stale ? choose(PLAIN_HELLO[reg.standing] ?? PLAIN_HELLO.any!, c, "hello") ?? choose(PLAIN_HELLO.any!, c, "hello2")
            : choose(HELLO[nk]?.[reg.standing] ?? HELLO[nk]?.any ?? HELLO.fair.any!, c, "hello") ?? choose(HELLO[nk]?.any ?? HELLO.fair.any!, c, "hello2");
          const ask = choose(ASK[slot], c, "ask") ?? ASK[slot][0];
          // two lines of speech at most: what they came for is on the chip beside their name, so a long hello stands alone
          line = hello ? (buying && fill(`${hello} ${ask}`, c).length > MAX_SAY ? hello : `${hello} ${ask}`) : null;
          if (hello) { used.add(hello); pushRecent(hello); }
        }
        if (line) line = fill(line, c);
      } else if (noticed?.earlier?.[c.name] && !c.coach && buying && again < 2) {
        // someone who was in earlier today says so (twice a rush at most, so it stays a pleasant surprise)
        const e = noticed.earlier[c.name];
        const t = choose(e.bought ? (e.two ? AGAIN_TWO : AGAIN_BOUGHT) : AGAIN_LEFT, c, "again");
        if (t) { again += 1; used.add(t); pushRecent(t); const both = fill(`${t} {n}, please.`, c, { last: goodName(e.good).toLowerCase() }); line = both.length > MAX_SAY ? fill(t, c, { last: goodName(e.good).toLowerCase() }) : both; }
      } else if (!remarked && noticed && !c.coach && (slot === "buy" || slot === "steal") && c.type !== "caravan") {
        // one remark a rush that shows the town has been paying attention
        const n = NOTICE.find((x) => x.when(noticed));
        const t = n ? choose(n.lines(noticed), c, "notice") : null;
        if (t) { remarked = true; used.add(t); pushRecent(t); const both = fill(`${t} {n}, please.`, c); line = both.length > MAX_SAY ? fill(t, c) : both; }
      }
      if (!line) line = speak(c, slot, slot === "buy" ? BUY : slot === "steal" ? STEAL : slot === "offer" ? OFFER : slot === "rival" ? RIVAL : WALK, undefined, o.line);
      said.set(key, line);
      return line;
    },
    result(c, x, serverLine) {
      const extra = { ask: x.asked ?? "", each: x.price, tag: c.tag, paid: x.price };
      if (x.push === "landed") return speak(c, "pushLanded", PUSH_LANDED, extra, serverLine);
      // knocked under the tag: never a line that says they paid the tag
      if (x.push === "missed" && x.sold && x.price < c.tag) return serverLine || fill(choose(PUSH_KNOCKED[c.type] ?? PUSH_KNOCKED.regular ?? [], c, "pushKnocked") ?? "{paid}, then.", c, extra);
      if (x.push === "missed") return speak(c, "pushMissed", PUSH_MISSED, extra, serverLine);
      if (x.push === "walked") return speak(c, "pushWalked", PUSH_WALKED, extra, serverLine);
      if (x.upsell === "took") return speak(c, "pair", PAIR, extra, serverLine);
      if (x.upsell === "declined") return speak(c, "justOne", JUST_ONE, extra, serverLine);
      if (!x.sold) return speak(c, "walked", WALKED, extra, serverLine);
      return speak(c, x.mood === "steal" ? "stole" : x.mood === "grumble" ? "grumble" : "happy", x.mood === "steal" ? STOLE : x.mood === "grumble" ? GRUMBLE : HAPPY, extra, serverLine);
    },
  };
}

/** For the Lab and tests: every line in the banks, to check for a repeat or a stray token. */
export const allLines = (): string[] => {
  const flat = (b: Bank) => Object.values(b).flat().map((l) => (typeof l === "string" ? l : l!.t));
  return [...[BUY, STEAL, OFFER, RIVAL, WALK, HAPPY, STOLE, GRUMBLE, WALKED, PUSH_LANDED, PUSH_MISSED, PUSH_KNOCKED, PUSH_WALKED, PAIR, JUST_ONE].flatMap(flat),
    ...Object.values(FOLK).flatMap((f) => Object.values(f).flat().map((l) => (typeof l === "string" ? l : l!.t)))];
};
