"""Per-item answer explanations for the MCQ bank — committed content.

Shown after a student answers: why the right choice is right, and why the
tempting wrong one tempts. Drafted once by scripts/gen_explanations.py
(grounded in each item's stem, choices, and learning objective), then
reviewed and committed here. Regenerate only for new items:
    .venv/bin/python scripts/gen_explanations.py   # fills missing ids only
"""
from __future__ import annotations

EXPLANATIONS: dict[str, str] = {
    "u1-budget":
        "The budget constraint maps all combinations that exactly exhaust your income at given prices. Students often confuse it with the optimal choice, but it shows what is affordable, not what is preferred.",
    "u1-compadv":
        "Comparative advantage is about opportunity cost, not speed or price. You have it in wool when you sacrifice fewer other goods to produce it, making specialization and mutual gains from trade possible. \"More wool per effort\" confuses comparative with absolute advantage, a common mistake.",
    "u1-marginal":
        "The next unit is all that matters now, because past spending is sunk and averages blur whether one more step helps or hurts. What you have already put in tempts because it feels relevant, but sunk costs cannot be recovered and should not drive new decisions.",
    "u1-opp":
        "The opportunity cost is only the best single alternative you sacrificed, not every possible option. Summing all alternatives is the classic trap; you only truly give up one next-best option when you commit to a choice.",
    "u1-scarcity":
        "Scarcity means wants exceed available resources, so every choice involves a trade-off. A common trap is confusing scarcity with a shortage, which is a temporary gap between quantity demanded and supplied at a given price, not a permanent condition of limited resources.",
    "u1-scarcity-2":
        "Scarcity is about real things: land, goods and hours are limited while wants are not. Doubling the coins adds no loaf, loom or hour, so the same goods are simply bid for with more coins and prices rise. \"It ends\" tempts because a fuller purse feels like plenty, but coins are a claim on goods, not goods. Scarcity is also not a matter of who holds the coins: it faces everyone.",
    "u1-scarcity-3":
        "Scarcity means your total resource (20 effort) is fixed while desired activities exceed it, forcing trade-offs. A shortage tempts because it sounds similar, but shortages are temporary price-driven gaps, not the permanent fact of limited resources.",
    "u1-scarcity-4":
        "Every choice means forgoing the next-best alternative, which is the opportunity cost. \"Shortage\" is the classic trap: it means supply falls short of demand at a given price, a temporary market condition, not the universal consequence of scarcity.",
    "u1-scarcity-5":
        "Time cannot be bought or created, so even infinite money leaves you with only 24 hours to allocate. The tempting wrong answer assumes scarcity is only about money, but scarcity applies to any limited resource, including time.",
    "u2-demand-qd":
        "A fall in bread's own price causes a movement along the existing demand curve, changing quantity demanded. The other options shift the whole curve by altering a non-price determinant. Income, preferences, and population are classic demand shifters, not price changes.",
    "u2-equilibrium":
        "The correct choice means no surplus or shortage exists, so there is no pressure to change price or quantity. \"Trading has stopped\" is a common trap: equilibrium means quantity supplied equals quantity demanded, not that exchange has ceased.",
    "u2-shift":
        "A curve shifts only when a non-price factor changes; the good's own price falling just moves you along the existing demand curve, which is the classic trap students fall into.",
    "u2-shortage":
        "A shortage means quantity demanded exceeds quantity supplied at the current price. \"The good is scarce\" is a common trap because scarcity is universal, but shortage is a specific price-caused gap between buying and selling quantities.",
    "u3-ceiling":
        "A binding price ceiling is a maximum price lawmakers set below equilibrium, which causes quantity demanded to exceed quantity supplied, creating a shortage. The tempting wrong answer is \"above the market price,\" but a ceiling set above equilibrium is nonbinding and changes nothing.",
    "u3-determinants":
        "A medicine with no substitutes fills a genuine need, so buyers pay almost any price, making demand inelastic. One bakery's bread is a common trap: because close substitutes exist nearby, demand there is actually very elastic.",
    "u3-dwl":
        "Deadweight loss is the value that simply vanishes when price controls or taxes prevent trades both parties would have accepted. It is not a transfer to someone else, which is the common trap: transfers like buyer savings or tax revenue still exist somewhere, but deadweight loss is gone entirely.",
    "u3-elastic":
        "The elasticity coefficient exceeds 1, meaning buyers respond strongly to price changes. A common trap is confusing elasticity with price volatility; elasticity measures buyer responsiveness, not how much prices fluctuate.",
    "u3-revenue":
        "When price rises and revenue falls, quantity dropped sharply enough to more than offset the price gain, so demand is elastic. \"Inelastic\" tempts because raising price sounds like it should earn more money, but that only holds when buyers barely reduce purchases.",
    "u4-dimreturns":
        "Each added worker contributes less extra output than the previous one because the fixed input, like capital or land, gets spread thinner. A common trap is confusing this with total output falling, but output still rises, just more slowly.",
    "u4-fixed":
        "Fixed costs do not change with output; the upkeep on a facility is the same whether you make 1 unit or 1,000. Two near misses tempt: a cost that is the same for each unit is a constant variable cost, and a cost already paid is a sunk cost, which is a different idea even though many fixed costs are also sunk.",
    "u4-marginal-cost":
        "Marginal cost is the added cost from producing one extra unit. A common trap is confusing it with average cost, which is total cost divided by quantity. Average cost falls when marginal cost is below it and rises when marginal cost is above it, hitting its minimum where the two curves cross.",
    "u4-shutdown":
        "Operating at a loss is rational when revenue exceeds variable costs, because fixed costs are owed regardless. The tempting wrong answer flips the logic: if revenue only covers fixed costs but not variable costs, every unit produced makes losses worse, so shutting down saves money.",
    "u5-barriers":
        "A Crown license is a legal barrier: without government permission, rivals simply cannot enter the market, so the monopolist keeps its markup. Strong demand and low prices attract competitors rather than block them, and many sellers describes competition, not monopoly.",
    "u5-entry":
        "Above-normal profits attract entry, which increases supply and drives prices down until economic profit falls to zero. \"Rise, since demand is growing\" tempts students who confuse the profits that attract sellers with the effect those sellers have once they arrive.",
    "u5-mr":
        "Selling one more unit requires lowering the price on all the units that would have sold anyway, so those units earn less than before. That lost revenue is subtracted from the new unit's price. Rising cost per unit tempts, but that is about marginal cost, not marginal revenue.",
    "u5-taker":
        "A price taker has no pricing power because buyers instantly switch to identical goods from rivals at the market price. If the seller charges even a penny more, they lose all customers and sell nothing.",
    "u6-commons":
        "It is rival (your catch reduces what remains) but non-excludable (no one can be kept out), so overuse follows. \"No use leaves less for others\" is the trap: that describes a public good, and rivalry is exactly what makes depletion the problem here.",
    "u6-externality":
        "The correct choice captures the defining feature: a third party bears a cost they did not agree to and cannot avoid. A producer's costs rising is tempting but that is a private cost, not an external one borne by bystanders outside the transaction.",
    "u6-freeride":
        "Non-excludability means no one can be blocked from consuming the good, so individuals have no incentive to pay voluntarily. The \"buy on credit\" choice tempts because both involve not paying upfront, but credit still requires eventual payment, which free riding does not.",
    "u6-pigou":
        "The tax adds the external cost to the firm's private cost, so output shrinks to the socially efficient level. Revenue is a side effect, not the goal, which makes \"raise revenue\" a common but wrong reason people cite for Pigouvian taxes.",
    "u7-antitrust":
        "Antitrust law targets harm to the competitive process, not individual competitors. The classic trap is thinking it shields small firms from losing, but losing to a more efficient rival is exactly how competition is supposed to work.",
    "u7-cartel":
        "Cartels coordinate output and pricing among multiple sellers to earn monopoly-style profits. The classic trap is confusing a cartel with a monopoly, but a monopoly is one firm acting alone, while a cartel is competing firms colluding together, and each member is always tempted to secretly undercut the agreed price.",
    "u7-diff":
        "When buyers see your product as distinct, some will pay a bit more rather than switch, so you face a downward-sloping demand curve instead of a flat one. Higher costs tempt as a reason, but costs do not make buyers willing to pay more, and your rivals are still there to limit how far you can push the price.",
    "u7-oligopoly":
        "In an oligopoly, only a few firms compete, so each firm must anticipate rivals' reactions before choosing price or output. Being too small to move the price describes a market of many small sellers instead, and identical goods tempt because some oligopolies sell them, but many do not.",
    "w1-budget-1":
        "3 grain and 1 wool costs 75 plus 50, which equals 125 coins, exceeding the 100-coin budget. The tempting trap is thinking 3 grain sounds modest, but adding even 1 wool pushes the total over the limit.",
    "w1-budget-2":
        "Landing on the budget line means spending exactly 120 coins: 1 bread (60) plus 1 medicine (60). One bread alone costs 60, which is affordable but sits inside the line, and the two bundles of three items cost 180, which is beyond it.",
    "w1-budget-3":
        "The price ratio determines the tradeoff: wool costs twice as much as grain (50/25 = 2), so selling one wool unit gives you exactly enough coin to buy 2 grain. \"1 grain\" tempts students who ignore the price ratio and assume a one-for-one swap.",
    "w1-budget-4":
        "The budget set shrinks and tilts away from bread: the most bread you can buy halves, while the most you can buy of anything else is unchanged. \"Stays the same\" tempts because your coin total has not moved, but those coins now buy less bread. It does not shrink evenly either, since only bread got dearer.",
    "w1-budget-diag":
        "Bundle C lies outside the budget line, meaning its total cost exceeds your income. A and B are tempting if you forget that points beyond the line, not just on it, are the unaffordable ones.",
    "w1-marg-2":
        "The 120 coppers is a sunk cost: it is gone whether or not you work today. Only today's extra benefits and extra costs matter for this decision. Counting it against today's harvest is the classic trap because it feels like responsible accounting but distorts the choice.",
    "w1-marg-3":
        "Sell the first 3: each brings 60 coppers against 40 coppers of inputs, a 20 coppers gain. The last two would cost 70 coppers each and bring only 60 coppers, losing 10 coppers apiece. Selling all 5 tempts because the whole order still shows a profit, and selling 4 tempts because the average cost stays under 60 coppers, but the decision turns on what each extra tool adds.",
    "w1-marg-4":
        "Stop when the next cast's expected catch is worth less than the best other use of that effort. Fishing until the bar is empty tempts because unused effort feels wasted, and comparing totals or averages tempts because the day still looks profitable, but only the next cast is still yours to decide.",
    "w1-opp-1":
        "The grain forgone is the next-best use of those 10 effort points, so it is the opportunity cost. \"Coins from wool\" tempts because it sounds like a cost, but that is the benefit of the choice, not what you gave up.",
    "w1-opp-2":
        "Compare the next cast with the best other use of that effort: if the catch is worth more, cast; if not, do the other thing. \"Worth more than nothing\" tempts because any catch feels like a gain, but the effort had another use and the catch has to beat it.",
    "w1-opp-3":
        "The opportunity cost is what you give up by fishing: 3 wool worth about 90 coppers total. Effort cost tempts because it feels like the real sacrifice, but opportunity cost is the forgone alternative's value, not the resource itself.",
    "w1-opp-4":
        "Keeping the wool means forgoing the coins you could earn by selling it now. \"It came free\" tempts many students, but the original cost is irrelevant; opportunity cost is always the best alternative you give up going forward, not what you paid before.",
    "w1-trade-1":
        "Each of you has a comparative advantage in one good, so specializing lets both produce more total output than if you split time evenly. Trade then shares those gains, raising both parties above what self-sufficiency allowed. \"Neither\" tempts because it sounds like a zero-sum swap, but specialization creates real surplus.",
    "w1-trade-2":
        "You have the lower opportunity cost for wool (giving up 1 grain) versus Rina's 2 grain, so you specialize there. The tempting wrong answer is Rina because she has absolute advantage in both goods, but comparative advantage, not absolute, determines who should specialize in what.",
    "w1-trade-3":
        "Voluntary trade happens only when both parties expect to be better off; if either side predicted a loss, they would simply walk away. The \"one side won, one lost\" choices are the classic zero-sum trap: trade creates gains for both, it does not redistribute a fixed prize.",
    "w2-demand-qd":
        "A price change moves you along an existing demand curve, not shift it. \"Shifted right\" is the classic trap: buying more feels like higher demand, but only non-price factors like income or tastes actually shift the curve.",
    "w2-diag-demand-shift":
        "More buyers entering the market is a demand shifter, moving the entire curve right. The trap is \"just a price change,\" which only moves you along an existing curve without shifting it.",
    "w2-diag-equil":
        "The market clears where the two curves cross, point E at price 50, because that is the only price where quantity supplied equals quantity demanded. \"The most any buyer will pay\" is a tempting trap; that is the demand intercept, not equilibrium.",
    "w2-diag-supply-shock":
        "When supply falls, sellers offer less at every price, so the curve shifts left. Buyers compete for the smaller quantity, bidding the price up while the amount actually traded falls. \"Quantity holds steady\" tempts those who forget that buyers move back along the demand curve as the price climbs.",
    "w2-dvq-2":
        "Quantity demanded rises when price falls, moving us down the existing demand curve. \"Demand\" is the tempting wrong pick, but demand only changes when something outside the price, like income or tastes, shifts the whole curve.",
    "w2-dvq-3":
        "Demand shifted right because a taste change makes buyers want more at every price, moving the entire curve. The trap is \"quantity demanded only,\" which describes movement along a fixed curve caused by a price change, not by a new fashion.",
    "w2-eq-1":
        "The market price is where buyers' bids and sellers' asks keep meeting, so trades go through. The tempting wrong answer is the highest ask posted, but that is just one seller's wishful price, not the price where actual deals happen.",
    "w2-eq-5":
        "Unsold loaves mean a surplus: at the going price, sellers offer more than buyers want. Sellers undercut each other to clear stock, which pushes the price down toward equilibrium. Raising the price to recover losses tempts because leftover bread costs the baker money, but a higher price would leave even more loaves unsold.",
    "w2-shift-1":
        "The festival increased consumers' desire to buy garments at every price, shifting demand right and driving prices up. Students often pick \"movement along demand\" thinking rising prices caused the shift, but the festival is the underlying cause, not the price change.",
    "w2-shift-2":
        "Sellers offering more because the price rose is a movement along the supply curve: the curve already says how much they bring at each price. Supply shifts only when something other than the good's own price changes, such as costs, tools or the number of makers. \"A shift of supply to the right\" tempts because more is on offer, but the price did that. The festival shifted demand; this question is about how sellers answered.",
    "w2-shift-4":
        "Lower production costs let sellers profitably offer more at every price, shifting supply right. \"Movement along the curve\" tempts students who confuse a price change (which moves along the curve) with a cost change (which shifts it).",
    "w2-shift-5":
        "A price change moves buyers along the existing demand curve to a new quantity demanded. The tempting trap is confusing this with a demand shift: new buyers, income changes, or preference changes shift the whole curve, but price alone does not.",
    "w2-shortage-1":
        "Unfilled bids mean buyers want more than sellers are offering at that price, which is the definition of a shortage. \"Surplus\" tempts because a busy festival feels like excess activity, but a surplus means unsold goods piling up, not unmet buyers.",
    "w3-ceiling-1":
        "At the ceiling price, sellers could not cover rising grain costs, so they baked less, while buyers still wanted the old quantity. This gap between quantity demanded and quantity supplied emptied shelves. \"Demand fell\" tempts because empty shelves feel like nobody wanted bread, but the opposite is true.",
    "w3-ceiling-2":
        "The price ceiling kept bread cheap for lucky buyers who actually found it, but caused shortages that left many buyers empty-handed and hurt bakers who sold at a loss or stopped producing. Only successful buyers gained, making \"every buyer\" a classic trap.",
    "w3-det-3":
        "Tapestries are a luxury, and going without is an easy substitute, so buyers stop buying when the price rises. Medicine, bread and the grain bakers must have are necessities with few substitutes, which makes their demand inelastic.",
    "w3-det-4":
        "Demand becomes more elastic over time because buyers need a while to find and switch to substitutes, such as other fuels or tools that burn less. \"Perfectly inelastic\" tempts because charcoal feels essential this week, but given enough time buyers find a way around a dear good.",
    "w3-det-5":
        "Cloth takes a big share of the tailor's budget, so a 10% rise costs real coppers and forces a rethink: buy less, find another weaver, change the line. Thread is so small a part of spending that a 10% rise is hardly noticed. \"Both alike\" tempts because the percentages match, but the share of the budget at stake is what drives how strongly a buyer responds.",
    "w3-diag-ceiling":
        "A price ceiling is set below equilibrium, so quantity demanded exceeds quantity supplied, creating a shortage of 40 units. The surplus option tempts because it looks like a price floor situation, but floors sit above equilibrium, not below.",
    "w3-diag-elastic":
        "The flat curve (B) shows quantity dropping sharply for a small price rise, meaning demand is elastic. A luxury with many substitutes behaves this way. The steep curve (A) tempts because \"steep\" sounds dramatic, but it actually means buyers barely react.",
    "w3-diag-floor":
        "A floor above equilibrium holds price too high, so sellers supply more (70) than buyers demand (30), creating a surplus of 40 units. The tempting wrong answer is \"shortage,\" which would follow a ceiling below equilibrium, not a floor above it.",
    "w3-diag-shortage-size":
        "At a price ceiling of 30, quantity demanded is 70 and quantity supplied is 30, so the shortage equals the gap between them: 70 minus 30 equals 40 units. A common trap is confusing the shortage size with the quantity demanded (70) or supplied (30) alone.",
    "w3-diag-tr":
        "With inelastic demand, a price increase raises total revenue because the percentage drop in quantity sold is smaller than the percentage price rise. \"The loaves lost outweigh the higher price\" is what would happen with elastic demand; a steep curve says buyers give up very few loaves.",
    "w3-dwl-2":
        "The trade would have created 35 of surplus (80 minus 45), split between buyer and seller. Since it never happens, that value vanishes entirely. \"Coins stay in town\" tempts because money is visible, but the lost surplus was never money to begin with.",
    "w3-dwl-3":
        "Deadweight loss is value destroyed, not moved. When price controls block mutually beneficial trades, both the buyer's surplus and seller's surplus on those units disappear entirely. \"Coins moved from sellers to buyers\" tempts because price controls do redistribute income, but redistribution is a separate effect, not a loss.",
    "w3-dwl-4":
        "When a price cap blocks a deal both sides want, the value that trade would have created is lost to everyone. Posting prices blocks nothing, a trade with an uneven split still leaves both sides better off, and repealing a binding cap removes deadweight loss that was already there.",
    "w3-elast-3":
        "Elasticity = 25% / 10% = 2.5, which exceeds 1, so demand is elastic. \"Inelastic\" tempts students who see a price rise causing a quantity drop and assume consumers \"need\" clothing, forgetting that 25% far outpaces the 10% price change.",
    "w3-elast-4":
        "Elasticity equals percent change in quantity divided by percent change in price: 4 divided by 20 equals 0.2. Because that is well below 1, demand is deeply inelastic. Many students flip the ratio and get 5, which is the classic trap.",
    "w3-elastic-1":
        "Medicine is a necessity with few substitutes, so buyers keep purchasing even at high prices (inelastic). Tapestries are a luxury that buyers can skip, so a price rise causes a big drop in quantity demanded (elastic). Blaming supply tempts because both markets had a rough season, but the question is how buyers responded to the price.",
    "w3-elastic-def":
        "Elasticity equals percent change in quantity divided by percent change in price: 30/10 = 3.0, which is elastic (magnitude above 1). A common trap is flipping the ratio, giving 0.33 and wrongly concluding demand is inelastic.",
    "w3-tr-1":
        "Revenue fell when price rose, meaning buyers cut quantity by more than enough to offset the higher price. That is the hallmark of elastic demand. \"Inelastic\" tempts because higher prices feel like they should mean more revenue, but that only holds when demand is inelastic.",
    "w3-tr-3":
        "Elastic demand means quantity rose enough to more than offset the lower price, so total revenue climbed. Inelastic is the classic trap: it sounds like \"not reacting,\" but inelastic demand would cause revenue to fall when you cut price.",
    "w3-tr-4":
        "Revenue rises when demand is inelastic because the price increase outweighs the small drop in quantity sold. \"Fall\" tempts students who forget that inelastic demand means buyers have few good substitutes and keep purchasing despite higher prices.",
    "w4-ac-2":
        "When marginal cost is below average cost, it drags the average down, just like a below-average score lowers your GPA. \"Up\" tempts because total cost rises, but that confuses total with average.",
    "w4-ac-3":
        "When a new unit costs more than the current average, it pulls the average up, just as one high test score raises your class average. \"More loaves spread the fixed cost\" tempts because fixed costs do spread, but rising marginal cost can outweigh that effect.",
    "w4-ac-4":
        "When MC is below AC, each extra unit pulls the average down; when MC rises above AC, it pulls the average up. So AC is at its minimum precisely where MC equals AC. The \"output is largest\" trap confuses maximum production with minimum cost.",
    "w4-ac-diag":
        "When MC is below AC, each extra unit costs less than the current average, dragging it down. When MC rises above AC, each unit costs more, pushing the average up. The minimum must fall exactly where they cross because that is the switch point between falling and rising.",
    "w4-cost-2":
        "Total cost adds fixed plus variable: 14 coppers + (6 coppers x 4) = 38 coppers. The 24 coppers trap is tempting because variable costs change with output, but fixed costs are real costs too and must be included.",
    "w4-cost-3":
        "Marginal cost is the added cost of one more unit, so it equals only the extra grain for that sack. The \"44 coppers divided by five\" trap tempts students who confuse marginal cost with average total cost.",
    "w4-cost-4":
        "The nightly upkeep is owed regardless of output, making it fixed. The other choices all change with production level, which is the classic sign of a variable cost, not a fixed one.",
    "w4-diag-costs":
        "Fixed costs, like rent or equipment loans, do not change with output, so their line is horizontal. \"All costs rise with output\" tempts because total cost does rise, but that reflects variable costs, not fixed.",
    "w4-diag-returns":
        "Diminishing marginal returns occur because capital (tools, space) is fixed, so each extra worker has less equipment to use. \"Rising fixed costs\" tempts students who confuse fixed inputs with fixed costs, but costs are not what the curve measures.",
    "w4-dim-1":
        "Diminishing marginal returns set in when more workers are added to a fixed input (the smithy), so each one adds less output than the one before. The scale answers are the classic trap: returns to scale and diseconomies of scale describe what happens when every input grows together, not when one stays fixed. Output is still rising, so marginal returns are not negative.",
    "w4-dr-3":
        "Marginal product is the *change* in output from adding one worker: 28 minus 24 equals 4. Choosing 28 is the classic trap because that is total output, not the addition the fourth worker alone contributes.",
    "w4-dr-4":
        "Fixed inputs like looms and floor space get shared among more workers, so each added worker contributes less new output. \"Later hires are less skilled\" is a common trap: diminishing returns is about fixed resources, not worker quality.",
    "w4-fc-1":
        "Building cost does not change with output, so it is fixed. Flour consumption rises as you bake more, so it is variable. A common trap is calling both variable because both feel like \"costs of running the business.\"",
    "w4-mc-1":
        "Fixed build cost is spread across every unit produced, so each extra unit carries a smaller share of that overhead, pulling average cost down. \"Stays constant\" tempts students who confuse this with constant marginal cost, but average cost keeps falling here.",
    "w4-shut-1":
        "Pause when the price is below what each unit costs in inputs, because then every unit made adds to the loss. The upkeep is owed tonight either way and the build cost is long spent, so neither belongs in tonight's decision. \"Earn something toward it\" tempts, but a unit that sells for less than its own inputs earns nothing toward anything. Had the price covered the inputs, running would be right even at an overall loss. Selling up mistakes one bad night for the long run.",
    "w4-shut-3":
        "Pausing is correct because price (25) falls below avoidable cost (30), so each tool made loses you an extra 5. The upkeep is owed tonight either way, so it never tips the decision. \"Each sale helps pay the upkeep\" is the classic trap: a cost you owe regardless cannot justify a sale that loses money. Exiting the trade is premature after one bad night.",
    "w4-shut-4":
        "Price 25 exceeds avoidable cost 18, so each unit contributes 7 toward the fixed upkeep; producing reduces the loss compared to shutting down. The tempting wrong answer adds fixed cost to avoidable cost, but upkeep is owed regardless, so it should not affect the produce-or-pause decision.",
    "w5-bar-2":
        "The license restricts the number of sellers by law, so outsiders cannot legally enter and undercut the price. Quality certification tempts because licenses sometimes do that, but here the key effect is limiting competition, not verifying product standards.",
    "w5-bar-3":
        "A rival pricing lower than you is just competition in action, not a barrier to entry. Barriers block new firms from entering the market; a rival already inside competing on price actually breaks down monopoly power rather than protecting it.",
    "w5-bar-4":
        "Winning the license means no rival can legally sell glowdye, so the holder earns monopoly profits above competitive returns. Standing in the Guild tempts because auctions feel status-driven, but rational bidders actually pay for the stream of protected profits the entry barrier creates.",
    "w5-barrier-1":
        "A Crown license is a classic legal barrier: rivals cannot legally enter no matter how profitable the market looks, so the monopolist keeps its markup. \"Richer buyers\" tempts because high willingness to pay raises prices, but without a barrier, competition would still erode profits.",
    "w5-diag-mr":
        "Selling an extra unit requires dropping the price on all previous units too, so the revenue gained from the new unit is offset by losses on existing units, pushing MR below price. The \"barred from charging\" option tempts students who confuse price regulation with monopoly pricing.",
    "w5-entry-1":
        "New sellers increase supply, pushing prices down. Incumbents lose market power as competition erodes their above-normal profits. \"Both rise\" tempts students who confuse new entry with rising demand, but more sellers mean lower prices, not higher ones.",
    "w5-entry-2":
        "Entry shifts supply right, driving the price down until profits return to normal. \"The trade is booming\" tempts because high profits feel like rising demand, but more sellers competing for the same buyers push prices down, not up.",
    "w5-entry-3":
        "Entry stops when profits drop to normal, because that is the only point where new rivals have no financial incentive to join. Students often misread \"competition erodes profits\" as driving price to zero, but price only falls to the point covering all costs, including normal profit.",
    "w5-entry-diag":
        "Entry increases supply, so the new equilibrium sits at a lower price and a larger quantity, and profits shrink toward normal. A rising price is the common trap: that is what a jump in demand does, not what more sellers do.",
    "w5-mr-1":
        "Cutting price to sell one more unit gains revenue from that unit but loses revenue on every unit you were already selling at the higher price. That lost revenue makes marginal revenue fall short of the new price. Students often pick \"equal to price,\" confusing monopoly with perfect competition where price never needs to drop.",
    "w5-mr-4":
        "The fifth vial brings in 55 but costs 5 on each of the four vials that used to sell at 60 (4 x 5 = 20), so marginal revenue is 55 minus 20, or 35. Choosing 55 is the common trap because it ignores the price cut on the earlier units.",
    "w5-mr-5":
        "A monopolist expands output only while marginal revenue covers marginal cost. Because marginal revenue is below price, it stops while buyers still value another unit above its cost, so it sells less than a competitive market would. It does reach its own best profit and does charge what buyers will pay; the shortfall is in quantity.",
    "w5-pt-2":
        "In a perfectly competitive market, identical goods from many sellers make buyers choose the cheapest option every time. Listing above the market price means zero sales, not loyalty. The tempting trap is thinking rivals will follow your lead, but they have no reason to.",
    "w5-pt-3":
        "A perfectly competitive seller has no power over price because rivals sell the same good at the market rate; charging more loses all customers instantly. The only real choice is quantity. \"What price to set\" tempts because sellers in other markets do set prices, but not here.",
    "w5-pt-4":
        "Without a binding agreement, each seller profits by undercutting rivals just slightly, capturing far more sales. That individual incentive is irresistible, so the cartel unravels. \"They can\" tempts because gentlemen's agreements sound stable, but they collapse without enforcement.",
    "w5-taker-1":
        "A price taker has no market power because buyers can instantly switch to identical grain from countless rivals, so any seller who charges even a penny more loses all customers. \"Price maker\" tempts because sellers do set a number, but they cannot choose one above the market rate.",
    "w6-com-4":
        "You capture only your own future share of the loss; the rest is spread across all other users. That gap between private and social cost is exactly what drives overuse. \"All of it\" tempts because it feels fair, but open access means costs are shared involuntarily.",
    "w6-com-5":
        "Owning a catch share means a healthy future stock raises the share's value, so the owner gains personally by conserving. The public appeal tempts because it speaks to behavior, but appeals fail when each angler's incentive still rewards taking more.",
    "w6-commons-1":
        "Each fisher captures the full value of every fish caught but spreads the depletion cost across all users, so fishing more is individually rational even as it destroys the shared stock. Blaming misjudgment tempts because the outcome looks foolish, but the fishery collapses even when everyone can see the stock falling.",
    "w6-commons-2":
        "Quotas cap total harvest at the sustainable level, and tradable catch shares let fishers buy and sell rights, so the catch stays limited while the fishery stays open. Subsidies are a classic trap because they lower costs and actually encourage more fishing, worsening overuse.",
    "w6-diag-commons":
        "Each fisher captures the full benefit of one more fish but shares the depletion cost across all users, so every individual keeps fishing past the point that is good for the group. Blaming the season or worn gear tempts because a falling catch looks like bad luck, but the cause is that nobody owns the stock.",
    "w6-ext-1":
        "The damage your smog does to others is an external cost you impose but never pay, so social cost exceeds your private cost by exactly that amount. The smog tax is tempting but only corrects the gap; it does not define it.",
    "w6-pig-2":
        "The tax internalizes the externality: the polluter now bears the cost of harm imposed on neighbors, so it acts as if that cost were its own. The tempting wrong answer \"raises every price equally\" misses that the tax targets only the smoky good, changing relative costs.",
    "w6-pig-3":
        "The levy makes each producer compare its cost of cutting smoke with the levy per unit; those who can clean up cheaply find that cheaper than paying, so they cut the most. \"Whoever produces the most smoke\" tempts because size feels decisive, but the cost of cutting is what drives the choice.",
    "w6-pig-4":
        "The scrubber pays off only if cumulative savings (60 coppers per night times enough nights) exceed the 250 coppers upfront cost. \"Never\" tempts because 250 coppers feels large, but fixed costs are only relevant compared to future benefits, not as an absolute barrier.",
    "w6-pigou-1":
        "The tax adds the external harm directly to the firm's private cost, so it produces and pollutes only up to the point where the full social cost is covered. Revenue and punishment may follow, but they are side effects, not the economic purpose.",
    "w6-psc-2":
        "Social cost adds the external harm to the private cost: 30 coppers you pay plus 10 coppers your neighbors bear equals 40 coppers. The 30 coppers trap is tempting because your ledger is real, but it ignores costs shifted onto others.",
    "w6-psc-3":
        "Producers only face private costs, so the good looks cheaper to make than it truly is, and output expands past the social optimum. \"Exactly the right amount\" tempts students who forget that unpaid external costs mean private and social incentives diverge.",
    "w6-psc-4":
        "You capture only your own harvest, not the extra orchard yields your blossoms create for others, so your private benefit falls short of the social benefit and you plant less than the efficient amount. \"Provided just right\" tempts because you do sell your herbs, but the price you get leaves out the benefit to the orchards.",
    "w6-pub-2":
        "Because no ship can be blocked from using the light, every captain has an incentive to let others pay and enjoy the benefit for free. This free-rider logic leaves the fund short. \"Exactly what is needed\" tempts those who assume people pay for what they use, but nobody can be made to.",
    "w6-pub-3":
        "Flood walls protect every shop whether or not each owner paid, so no one can be excluded and one shop's protection does not reduce another's. That non-excludability lets everyone free ride, so voluntary funding falls short of the socially optimal level.",
    "w6-pub-4":
        "A public good is both non-rival (one person's use does not reduce others') and non-excludable (no one can be kept out), so people free ride on others' contributions, and voluntary funding produces too little of it.",
    "w6-pub-lighthouse":
        "The lamp's benefit reaches every merchant, giver or not, and nobody can be kept out of it, so waiting for others to pay is the tempting private choice even though the town is better off funded. The refund idea tempts, but a money-back rule takes the risk out of giving; it does not take away the reason to free ride.",
    "w7-anti-1":
        "Divestiture breaks up monopoly control, pushing price down and output up toward the competitive equilibrium. The tax-revenue choice tempts because governments do benefit fiscally, but that is a side effect, not the economic justification for the remedy.",
    "w7-anti-2":
        "Antitrust law addresses market power that harms buyers through higher prices, not size alone. \"Any merchant who grows large\" is the classic trap: bigness is not itself illegal; only practices that suppress competition and raise prices are.",
    "w7-anti-3":
        "Fines directly punish the illegal agreement to fix prices. Divestiture tempts because Petra also has market power, but breaking up her holdings targets concentration, not the separate act of collusion. Price ceilings and subsidies address neither problem.",
    "w7-anti-4":
        "Antitrust law targets harm to competition and consumers, not size alone. A firm that dominates by innovating and cutting prices benefits buyers, so intervening would punish the very behavior markets are meant to encourage. \"Never\" is the trap: it confuses bigness with wrongdoing.",
    "w7-cart-3":
        "Every member faces the same temptation to shade price and steal sales, so defection is individually rational even though it destroys collective profits. \"The Crown forbids it\" tempts because real cartels sometimes invoke legal cover, but the instability is internal, not external.",
    "w7-cart-4":
        "Fewer members make monitoring simpler, so defection is caught quickly and punishment follows fast. Many members with secret sales is the classic trap: it sounds stable, but hidden deals make cheating nearly undetectable, which actually destroys cartels.",
    "w7-cart-5":
        "A secret price cut pays only while the others keep the high price. When every trade is printed, a cheap sale is seen at once and the others cut too, so the gain from cheating disappears and the compact holds more easily. \"It grows\" tempts because public prices show what to beat, but they show the cheater too. The same record is also the evidence the Crown would need.",
    "w7-cartel-1":
        "Selling below 200 lets a cheater steal customers from rivals who still honor the agreement, boosting that firm's profit in the short run. Raising price to 250 tempts no one individually because customers would simply buy from the other members still charging 200.",
    "w7-diff-1":
        "Differentiation makes your product distinct enough that some buyers will pay a bit more rather than switch at once, which gives you a little power over your own price. \"Removes every rival\" tempts because premiums feel monopoly-like, but many tapestry makers still compete nearby.",
    "w7-diff-2":
        "A unique brand makes some buyers loyal to you specifically, so your demand curve slopes downward instead of lying flat, letting you raise price without losing everyone. \"Lowers costs\" tempts some, but differentiation is about demand, not cost savings.",
    "w7-diff-3":
        "Many sellers compete, but each product differs slightly, giving sellers some price-setting power without full monopoly control. Students often pick \"one seller\" because \"monopoly\" appears in the name, but that word refers to each firm's tiny pricing power, not market dominance.",
    "w7-diff-4":
        "Nearby substitutes let buyers switch if prices rise too far, so the seller's pricing power is real but small. \"Nothing\" tempts because a known mark feels like a monopoly, but competition stays real.",
    "w7-inter-1":
        "Oligopoly is correct because firms are few enough that each one's profit depends on what rivals charge, making strategy interdependent. Monopoly tempts because it involves pricing power, but a monopolist has no rivals to react to.",
    "w7-oli-2":
        "Low gives you 140 against 100, so undercutting pays when your rival prices High. Fear of a price war tempts, but the question fixes the rival's move at High, and the payoffs for that case are not equal. Compare the numbers for the case you are actually in.",
    "w7-oli-3":
        "With only a few firms, each must watch and react to named competitors. The tempting wrong answer is that buyers stop comparing prices; in reality buyers still compare, but sellers gain strategic power because their individual choices visibly affect rivals.",
    "w7-oli-4":
        "Both players follow the same logic: undercutting looks profitable no matter what the rival does, so both choose Low. That is the Nash equilibrium, even though Both High would pay more. \"Both High\" tempts because it looks mutually beneficial, but nothing enforces it.",
}


# -- feedback for each wrong option --------------------------------------------
# WRONG[item id][option index] is what a student hears when they pick that wrong
# option: the misunderstanding behind it in everyday words, why it tempts, and
# the idea that fixes it, without handing over the right answer (they may retry).
# The index is the option's place AS WRITTEN in bank.py (`Question.authored_index`,
# the same index a CheckAttempt row stores), so neither the load-time rotation nor
# a student's shuffle changes which text they get. Every MCQ has an entry for each
# wrong option and none for the right one (tests/test_bank_quality.py).
WRONG: dict[str, dict[int, str]] = {
    "u1-budget": {
        1: "That is your favorite choice, which comes from what you like. A budget constraint says nothing about likes; it only marks what your coins can reach.",
        2: "This is about earning, and a budget constraint is about spending. It takes your coins as given and asks what they can buy.",
        3: "Meeting your needs cheaply is a sensible goal, but it is one particular choice. A budget constraint shows the whole edge of what you could pick, not a single pick.",
    },
    "u1-compadv": {
        1: "Being the fastest is a real advantage, but it is a different one. Comparative advantage asks what you give up to make wool, and a slower maker can still give up less.",
        2: "Going where the coins are is good sense, but it is about prices. Comparative advantage is about what making wool costs you in other goods you could have made.",
        3: "A license does keep rivals away, but that is about rules. Comparative advantage would exist with no licenses at all, because it comes from what each maker gives up.",
    },
    "u1-marginal": {
        1: "Checking the totals tells you whether the whole effort has paid off so far. It cannot tell you whether one more step is worth taking, which is the question at the margin.",
        2: "What you have put in feels as if it should count. It is spent whatever you do next, so it cannot guide the next step.",
        3: "Averages are a handy summary of the past. They blend good and bad steps together, so they can hide whether the next step still pays.",
    },
    "u1-opp": {
        1: "It feels thorough to count everything you passed up. You could only have done one of those things instead, so only the best of them was really given up.",
        2: "The price paid is the cost you can see, so it is the first thing that comes to mind. Opportunity cost looks past the coins to what else they, or your time, could have done.",
        3: "Effort spent feels like the true cost of doing something. The idea here is about what that effort could have gone to instead.",
    },
    "u1-scarcity": {
        1: "That describes a shortage, which happens in one market at one price and can go away. Scarcity is a bigger and more lasting fact about wants and resources in general.",
        2: "Rising prices make everyone feel pinched, so this is easy to pick. Scarcity would still be there if prices never moved, because it is about resources and not about coins.",
        3: "Unequal shares are real, but that is about who has what. Scarcity applies to rich and poor alike, since nobody has enough for everything they might want.",
    },
    "u1-scarcity-2": {
        0: "A fuller purse does feel like plenty. Coins are only a claim on goods, and doubling them does not put one more loaf on a shelf.",
        1: "More coins sounds as if it should make buying easier. With the same goods and twice the coins, think about which way sellers will move their tags.",
        3: "It is true the silver changes who can outbid whom. Even the richest merchant still has limited hours and goods to choose among, so the limit faces everyone.",
    },
    "u1-scarcity-3": {
        1: "Running out of effort does feel like a shortage. A shortage is about a price being too low in a market, and nobody is selling you effort here; you simply have a set amount.",
        2: "Better planning does help you get more out of a day. Even the best plan cannot fit unlimited wishes into 20 effort, so something still has to give.",
        3: "It is tempting to blame the price of each action. Make every action cheaper and you would only wish for more of them; the limit on effort would still bind.",
    },
    "u1-scarcity-4": {
        1: "Scarcity and shortage sound alike, which makes this an easy slip. A shortage only appears when a price is held too low, while the thing you are looking for comes with every choice.",
        2: "A deadweight loss comes from trades being blocked, which is a special case. The question asks what follows from every single choice, even a perfectly good one.",
        3: "Scarce things do often cost more, so this feels right. Some choices involve no price at all, such as how to spend your effort, yet they still mean giving something up.",
    },
    "u1-scarcity-5": {
        1: "It is true that money can lose value, but that is not what limits this merchant. Look for the thing in the question that the purse cannot add to.",
        2: "Sellers might well charge a rich buyer more, but a bottomless purse can pay any price. Look for the thing the merchant cannot get more of at any price.",
        3: "It is natural to think of scarcity as only a money problem. The question names a second limit that no amount of coin can stretch.",
    },
    "u2-demand-qd": {
        1: "More income does lead people to buy more bread. It does so at every price, which moves the whole curve rather than a point on it.",
        2: "A change in fashion changes how much people buy. It is a change in taste, so buyers want more at every price and the curve moves.",
        3: "More people means more bread sold. More buyers at every price is a move of the whole curve; look for the event that leaves the curve alone.",
    },
    "u2-equilibrium": {
        1: "It would be nice if a market at rest left everyone satisfied. Plenty of people still cannot afford what they would like; the two sides only have to match at the going price.",
        2: "Breaking even is about a seller's profit, which is a separate matter. Equilibrium is about buyers' and sellers' plans fitting together.",
        3: "A steady price can look like a market gone quiet. Trade carries on briskly at equilibrium; it is the pressure on the price that has stopped.",
    },
    "u2-shift": {
        1: "A lower price does lead buyers to take more. That is a move along the curve they already had, so the curve itself stays put.",
        2: "More goods on the market does change things, but it is a change on the sellers' side. A demand curve moves only when buyers change.",
        3: "A shortage and a rising price often go along with strong demand. They are what happens after the curve moves, not the reason it moved.",
    },
    "u2-shortage": {
        1: "Scarcity and shortage sound alike, so this is an easy slip. Nearly everything is scarce all the time, while a shortage comes and goes with the price.",
        2: "A high price hurts, but it is not a shortage. A shortage in fact shows up when the price is too low for the two sides to match.",
        3: "Empty shelves do go with a shortage. Sellers could usually bring more at a better price, so the gap depends on the price and need not last.",
    },
    "u3-ceiling": {
        1: "You are right that a ceiling is a maximum. One set above the market price never gets in the way, so it does not bind; think about where it has to sit to matter.",
        2: "This describes a floor that binds. A ceiling works from the other side, like the ceiling of a room: it stops the price from rising.",
        3: "A minimum price is a floor, and one set this low would not bind anyway. A ceiling limits how high the price may go.",
    },
    "u3-determinants": {
        1: "Bread is a staple, so it looks like something people must buy. They do not have to buy it from this bakery, though, with five others nearby.",
        2: "A tapestry is costly, which can make it seem that its buyers do not care about price. It is easy to go without, so buyers walk away when the price rises.",
        3: "A cheap snack hardly dents a budget, which points toward buyers not caring about price. A dozen close alternatives matters more, since switching is effortless.",
    },
    "u3-dwl": {
        1: "A cap does shift coins from one side to the other. Shifted coins still belong to someone, while deadweight loss is value that ends up with nobody.",
        2: "A levy feels like a loss to the people who pay it. The Crown still holds that revenue, so it has moved rather than disappeared.",
        3: "Losing profit to a rival stings for the seller. Buyers gain from the lower prices, so that value has changed hands rather than vanished.",
    },
    "u3-elastic": {
        1: "You have the right comparison but the wrong way round. Think of elastic as stretchy: the quantity stretches a long way when the price moves.",
        2: "A price that jumps around is called volatile, which is easy to mix up with elastic. Elasticity is about how buyers respond to a price change, not how often the price changes.",
        3: "Revenue is a good clue to elasticity, but this is the pattern for the other kind of demand. When buyers react strongly, a higher price loses more in sales than it gains.",
    },
    "u3-revenue": {
        1: "It is natural to expect a higher price to earn more. That holds only when buyers barely cut back, and in that case revenue would have risen.",
        2: "If lost sales exactly matched the price rise, revenue would have stayed the same. It fell, so the lost sales were the bigger effect.",
        3: "Revenue alone can look like too little to go on. It is price times quantity, so how it moves after a price change tells you which of the two moved more.",
    },
    "u4-dimreturns": {
        1: "Diminishing sounds like shrinking, so falling output seems to fit. Output still grows with each worker; it is the size of each new step that shrinks.",
        2: "It is natural to look at the workers themselves. The idea holds even when every worker is equally able, because they share something that does not grow.",
        3: "This is about cost, and it runs the wrong way. When each worker adds less, extra output tends to get dearer, not cheaper.",
    },
    "u4-fixed": {
        1: "This describes a cost that follows your output. A fixed cost is the opposite kind: it does not respond to how much you make.",
        2: "Many fixed costs are also gone for good, so the two ideas often travel together. A cost that cannot be recovered is called sunk; fixed is about not changing with output.",
        3: "The words are close, which makes this an easy slip. A cost that is the same per unit adds up as you make more, so the total changes with output.",
    },
    "u4-marginal-cost": {
        1: "That is the average cost, which is easy to mix up with marginal cost. Marginal means at the edge: it looks at one extra step, not at the whole run.",
        2: "The facility is the biggest bill, so it comes to mind first. That cost stays the same however much you make, and marginal cost is about what changes.",
        3: "Costs you can avoid do matter when deciding whether to run at all. Marginal cost is narrower: it looks at a single extra step in output.",
    },
    "u4-shutdown": {
        1: "You have the right two kinds of cost, but the wrong way round. Fixed costs are owed whether you run or not, so ask which costs running actually adds.",
        2: "A costly facility makes it hard to stop. What you paid to build it is gone either way, so it cannot be a reason to run when sales do not even pay for the inputs.",
        3: "Closing at the first sign of a loss feels prudent. Some bills arrive even when you are closed, so staying open can sometimes lose less.",
    },
    "u5-barriers": {
        1: "Strong demand makes a market worth being in. That draws newcomers in, where a barrier is something that keeps them out.",
        2: "A low price does make a market less inviting. It is not an obstacle, though: anyone who wants to sell at that price still can.",
        3: "A crowded market can look hard to break into. Lots of sellers is a sign that getting in is easy.",
    },
    "u5-entry": {
        1: "Fat profits can look like a sign that demand is growing. Entry adds sellers and not buyers, so think about what more goods on offer does to the price.",
        2: "Newcomers might like to charge the old price. With more to sell and the same buyers, someone has to cut the price to find customers.",
        3: "You have the price right. Each seller now gets a lower price and a smaller share of the buyers, so think again about their profit.",
    },
    "u5-mr": {
        1: "A levy would cut into what the seller keeps, so it sounds plausible. The gap is there with no levy at all; it comes from what happens to the price when one more unit is sold.",
        2: "Buyers may resent a single seller, but they pay the posted price like anyone else. Look at what the seller has to do to the price to find one more buyer.",
        3: "Rising cost is a real thing, but it is about making the unit. The question is about the coin that comes in from selling it.",
    },
    "u5-taker": {
        1: "The name sounds like someone who takes what they please. It means the reverse: the seller has to take the price as they find it.",
        2: "Buying low and selling high is what a trader does, and it is a different idea. Price taker is about how much say a seller has over the price.",
        3: "A price fixed by the Crown would also leave a seller without a say. A price taker's price comes from the market, where many rivals offer the same thing.",
    },
    "u6-commons": {
        1: "You have the open access right. A fishery differs from something like a lighthouse in one way: think about what happens to the fish when one person takes some.",
        2: "Licenses are one way to protect a resource. A common resource is the case before any such protection, when nobody can be kept out.",
        3: "An owner who manages the resource is one of the cures. A common resource is the problem case, where nobody is in a position to manage it.",
    },
    "u6-externality": {
        1: "Rising costs are a real problem for the producer, but the producer is the one who pays them. An externality is about costs that fall on someone else.",
        2: "A high price does shut some buyers out. Those buyers are part of the market and can choose not to buy; an externality lands on people who had no say.",
        3: "A levy is often the answer to an externality, which makes the two easy to mix up. The externality is the problem that comes before any levy.",
    },
    "u6-freeride": {
        1: "Buying on credit does mean enjoying something before paying. The bill still comes in the end; a free rider never gets one.",
        2: "Undercutting gets buyers a better price, which can feel like a free gain. Buyers still pay for what they take; free riding is about not paying at all.",
        3: "Switching to something cheaper is ordinary thrift. A free rider goes a step further and uses a good without paying, because nobody can stop them.",
    },
    "u6-pigou": {
        1: "The tax does bring in coin. Its job would be done even if the coin were given away, because the point is to change what producers choose.",
        2: "It can feel like a penalty for doing well. The tax is tied to harm and not to profit, so a profitable producer who harms nobody pays nothing.",
        3: "Less pollution is the aim, but usually not none at all. The tax leaves each producer free to carry on wherever the good made is worth more than the harm done.",
    },
    "u7-antitrust": {
        1: "It is natural to side with the small seller. Losing to a rival who serves buyers better is how competition is meant to work, so the law looks after something else.",
        2: "Capping prices is a different tool, a price ceiling. Antitrust works on how the market is set up and leaves the prices to follow from that.",
        3: "Antitrust is not a way of raising coin. It is concerned with how firms treat buyers and rivals, not with how much they pay the Crown.",
    },
    "u7-cartel": {
        1: "A guild is also a group of sellers, so the two are easy to mix up. A cartel exists for the sake of the price, not the quality.",
        2: "Large firms in one trade can still compete hard against each other. A cartel needs something more: an understanding among them.",
        3: "A cartel tries to behave like a single seller, which is why this is close. It is made up of several sellers who could compete but choose not to.",
    },
    "u7-diff": {
        1: "Higher costs may make you want a higher price, but buyers do not pay more because you spent more. Look at what changes in the buyer's mind.",
        2: "No permission is involved. The power comes from buyers themselves, some of whom now have a reason to pick yours.",
        3: "Your rivals are all still there, which is why the power is only a little. Think about how buyers now compare your product with theirs.",
    },
    "u7-oligopoly": {
        1: "That describes the market with many small sellers. In an oligopoly each seller is big enough that its choices change things for the others.",
        2: "No authority sets prices in an oligopoly. Sellers choose their own, and the hard part is guessing what the others will choose.",
        3: "Some oligopolies do sell identical goods, but many do not. Look for the feature that follows simply from there being only a few sellers.",
    },
    "w1-budget-1": {
        0: "Four of anything can sound like a lot, but price it out: four grain at 25 each comes to exactly 100, which you can just afford. Add up each of the other bundles the same way.",
        1: "Wool is the dearer good, so two of them looks risky, but two at 50 each is exactly 100, which your purse covers. Try totting up the mixed bundles.",
        2: "A mixed bundle is harder to judge by eye, but this one costs 50 for the grain and 50 for the wool, exactly 100. One of the other bundles comes to more than you hold.",
    },
    "w1-budget-2": {
        1: "This bundle has the right goods in it, but add up the bill: three items at 60 each is more than 120. A bundle on the line uses up your coins exactly.",
        2: "It is easy to count goods instead of coins. Three items at 60 each comes to 180, which is past your budget line, not on it.",
        3: "You can certainly afford this one, since it costs only 60. That leaves coins unspent, which puts it inside the line; a bundle on the line uses up your coins exactly.",
    },
    "w1-budget-3": {
        1: "You have the two prices the wrong way round. Wool is the dearer good here, so letting one go frees up more than a single grain costs.",
        2: "A one-for-one swap feels natural, but the two goods do not cost the same. Compare the coins one wool frees up with the price of one grain.",
        3: "You are right that one wool buys more than one grain, but this overshoots. Giving up one wool frees 50 coins, so see how many grain at 25 that pays for.",
    },
    "w1-budget-4": {
        1: "Your coin count has not changed, so it is tempting to say nothing has. What counts is what those coins can buy, and one of the things you buy just got dearer.",
        2: "A higher price can sound like bread became more valuable to you. You are the buyer here, so a higher price means each coin stretches less far.",
        3: "You are right that you can afford less. Only one price changed though, so think about which bundles are hit hard and which are hardly touched.",
    },
    "w1-budget-diag": {
        1: "Sitting on the line can look like being at the limit and so out of reach. A point on the line uses up your coins exactly, which you can still pay for.",
        2: "A point inside the line costs less than you hold, so it is well within reach. Look for the point that costs more than your purse.",
        3: "It is fair to assume a chart only shows choices you can make. Check each point against the line: anything past it costs more than you have.",
    },
    "w1-marg-2": {
        1: "Wanting to earn your money back first is a very human feeling. The 120 coppers is gone whatever you do today, so it cannot tell you whether today's work is worth doing.",
        2: "Charging the farm against today's harvest feels like careful bookkeeping. That money is spent whether you work or rest, so it should not tip today's decision either way.",
        3: "Spreading a big cost over the week sounds reasonable for a ledger. For today's choice, a cost you cannot get back does not change what working today gains you.",
    },
    "w1-marg-3": {
        1: "You are right that the whole order still makes money. Look at the last two tools on their own, though: each costs more to make than the caravan pays for it.",
        2: "The average cost does stay under 60 coppers, which makes a fourth tool look fine. An average hides what that one extra tool costs, so price the fourth tool by itself.",
        3: "Stopping early feels safe. Check the third tool by itself first: it still costs less to make than it sells for.",
    },
    "w1-marg-4": {
        1: "Leftover effort feels wasted, so fishing it all away seems thrifty. Effort you do not cast can go somewhere else, so ask whether the next cast beats that other use.",
        2: "A day that is still in profit feels like a reason to carry on. Totals can stay healthy long after the latest casts have stopped paying, so judge the next cast by itself.",
        3: "Comparing with your average sounds like a careful rule. The average is about casts already made; what matters is how the next one compares with your other uses for that effort.",
    },
    "w1-opp-1": {
        0: "Those coins are what the wool brings you, so they are the reward for your choice, not its cost. A cost is something you went without, so ask what else those 10 effort points could have brought home.",
        2: "Effort does come back tomorrow, which makes it feel free. Today's 10 points could still only be used once, so think about what you passed up by using them this way.",
        3: "The effort is what you paid, so it is natural to call it the cost. Effort only matters for what it can get you, so look for the best thing those same points could have produced.",
    },
    "w1-opp-2": {
        0: "Any catch feels like a gain, since it is more than you had before. The effort had another use too, so the catch has to be compared with something better than nothing.",
        2: "A rising price is good news, but yesterday's price is not what you are choosing between. Set today's catch beside whatever else that effort could earn you today.",
        3: "Leftover effort feels wasted, so spending it all seems sensible. Having effort to spend does not make fishing the best place to spend it, so weigh the cast against your other options.",
    },
    "w1-opp-3": {
        1: "The effort is what you spend, so it feels like the cost. What matters is the best thing that same effort could have earned, and the question tells you what that was.",
        2: "That is what fishing brings in, so it is the benefit of your choice. The cost of choosing to fish is whatever you passed up to do it.",
        3: "Effort does refill at dawn, which makes it feel free. Today's 6 points can still only go to one job, so the other job's earnings are what you give up.",
    },
    "w1-opp-4": {
        1: "A gift feels as if it costs nothing to hold on to. What you paid in the past is not the point; ask what you could do with the wool today if you let it go.",
        2: "That effort was real, but it was spent long ago and by someone else. The cost of keeping the wool is about your own choices now, not about how it was made.",
        3: "What a thing cost in the past feels like its true value. That money is gone either way, so look instead at what the wool could bring you today.",
    },
    "w1-trade-1": {
        0: "It can look as if the faster wool gatherer is the one who gains. Your classmate is just as far ahead of you in grain, so think about what each of you can get by doing what you do best.",
        1: "It can look as if the other side must be getting the better deal. You are as far ahead in wool as they are in grain, so look at what each of you ends up with after the swap.",
        3: "A swap can seem to only move goods from one hand to another. Here each of you makes your own good far faster, so specializing first means there is more of both goods to share.",
    },
    "w1-trade-2": {
        1: "Rina is faster at wool, so she looks like the obvious pick. Being faster is not the test; compare how much grain each of you gives up to make one wool.",
        2: "When one person is better at everything it can seem there is nothing to trade for. Rina still has to give something up to make wool, so compare what wool costs each of you in grain.",
        3: "Splitting your time feels safe and fair. It ignores that wool costs the two of you different amounts of grain, and that difference is where the gain from trading comes from.",
    },
    "w1-trade-3": {
        1: "It is common to picture a trade as a contest with one winner. Nobody was forced to the table, so ask why the buyer agreed if they expected to lose.",
        2: "A good price for the buyer can look like a loss for the seller. The seller was free to say no, so ask why they went ahead.",
        3: "People do misjudge prices now and then, so this feels safe to say. A freely made trade does not need anyone to be wrong; think about why each side said yes.",
    },
    "w2-demand-qd": {
        0: "Buying more feels like wanting more. The only thing that changed was bread's own price, and a price change moves you along a curve you already had.",
        1: "A lower price can look like a sign of weaker demand. Your wish for bread at each price did not change; you just faced a lower price.",
        3: "Reacting to a price does show that your buying depends on price. That reaction is already built into the curve, so reacting does not change the curve itself.",
    },
    "w2-diag-demand-shift": {
        0: "A slide along the old curve would stay on the solid line. The dashed line is a whole new curve, which takes something other than price to cause.",
        2: "A drop in supply would also raise the price. The dashed line runs alongside the demand curve, and the story is about new buyers arriving.",
        3: "The price does change in the end. The chart shows a new dashed curve, so something more than the price has moved.",
    },
    "w2-diag-equil": {
        1: "That is the top of the demand line, the most the keenest buyer would pay. At that price sellers would bring far more than buyers want, so the market would not clear.",
        2: "Rivalry does push prices down, but only so far. At a price of zero buyers would want a great deal and sellers would bring nothing.",
        3: "The lines do slope opposite ways, and that is exactly why they meet. Look for the one point both lines share.",
    },
    "w2-diag-supply-shock": {
        1: "This is what the chart would show if supply had grown. A drought leaves less grain to sell, so follow the dashed line to where it meets demand.",
        2: "Price and quantity rise together when buyers want more. Here the sellers' side shrank, so trace where the dashed supply line crosses demand.",
        3: "You have the price right. As the price climbs, some buyers drop out along the demand curve, so check the quantity at the new crossing.",
    },
    "w2-dvq-2": {
        1: "More loaves sold feels like more demand. The word demand means the whole curve, and that only moves when something other than the price changes.",
        2: "It sounds safe to say both went up. Only the price changed here, and a price change moves buyers along the curve without moving the curve.",
        3: "Shoppers did carry home more loaves, but the question says nothing changed on the sellers' side. Look at what buyers did in response to the lower price.",
    },
    "w2-dvq-3": {
        1: "Buyers will end up taking more, so this is tempting. A slide along the curve needs a price change to cause it, and here the cause is a change in taste.",
        2: "Sellers may well respond later. The Crier's news is about what buyers want, so the change starts on the buyers' side.",
        3: "It can seem that nothing is real until the price moves. Buyers wanting more at every price is already a change, and it is what will move the price.",
    },
    "w2-eq-1": {
        0: "It is easy to imagine someone in charge setting the price. In an order book nobody announces it; it comes out of what buyers and sellers post.",
        2: "An average sounds fair and stable. Old trades from weeks ago say little about where deals are being struck right now.",
        3: "An ask is only what one seller hopes to get. A price only counts as the market price when buyers are actually willing to meet it.",
    },
    "w2-eq-5": {
        1: "A baker who lost money will want to make it back. With loaves already going unsold, a higher price would leave even more on the shelf.",
        2: "A closing price can feel like a final verdict. Unsold loaves show that buyers and sellers did not match up at it, so there is pressure for it to move.",
        3: "It can seem that only the Crown can clear a glut. Sellers stuck with stock have their own reason to act, and they do not need to wait for anyone.",
    },
    "w2-shift-1": {
        0: "Prices did rise, so sliding up the curve looks right. A slide along a curve is what a price change causes; the festival is the reason buyers wanted more in the first place.",
        2: "A fall in supply would also push prices up, so this is a fair guess. The festival changed how keen buyers were, not what makers could produce.",
        3: "Sellers did end up selling more at a higher price, which is a slide along their curve. That was their response; the festival itself acted on the buyers' side.",
    },
    "w2-shift-2": {
        0: "More garments on offer does look like supply growing. Ask what changed for the makers: only the price they could get, and the supply curve already describes how they answer a price.",
        2: "The festival did shift demand, and that is what raised the price. This question is about what the makers did next, so look at the selling side.",
        3: "Higher prices can feel like a sign of things running short. Here makers are bringing more to market, not less, and nothing changed for them except the price.",
    },
    "w2-shift-4": {
        1: "Cheaper cloth making sounds like good news for buyers. The looms changed the weavers' costs, so the change starts with the sellers.",
        2: "A slide along the supply curve happens when the price of cloth changes. Here the weavers' costs changed, which changes how much they offer at every price.",
        3: "You have the right curve, but think about the direction. Lower costs make weavers willing to offer more cloth at each price, not less.",
    },
    "w2-shift-5": {
        1: "The festival does change how many garments sell. It changes how much buyers want at every price, which moves the whole curve rather than a point on it.",
        2: "A drought certainly changes the market. It changes how much grain can be offered at every price, so the curve itself moves.",
        3: "More bakers mean more bread, which can look like a simple move. New sellers add to what is offered at every price, so the whole curve moves.",
    },
    "w2-shortage-1": {
        0: "A busy, crowded market can feel like too much of something. Ask which side is left waiting: here it is buyers with unfilled bids, not sellers with unsold goods.",
        2: "A market at rest would have bids and asks matching up. A pile of unfilled bids means the two sides are not meeting at this price.",
        3: "Elastic demand is about how strongly buyers react to a price change. The picture here is simpler: at the current price, one side wants more than the other is offering.",
    },
    "w3-ceiling-1": {
        0: "The drought did make grain dearer, which started the trouble. Bakers could still bake at a price that covered their costs; the trouble is what happens when the price is not allowed to rise.",
        2: "It is tempting to look for someone who took the bread. Nobody needed to: think about how much bakers want to sell, and how much buyers want to buy, at a price held down by law.",
        3: "Empty shelves can look like a market nobody is using. It is the reverse: at a low price buyers want plenty, so ask what happened on the sellers' side.",
    },
    "w3-ceiling-2": {
        0: "A low price sounds like a gift to all buyers. A low price only helps if there is a loaf to buy, and the decree left many shelves bare.",
        1: "More buyers at the door can look like good business. Bakers were made to sell below what the bread was worth to them, and many baked less because of it.",
        3: "These buyers did face a low price on paper. A cheap loaf that is not on the shelf helps nobody, so think about who actually went home with bread.",
    },
    "w3-det-3": {
        1: "Medicine is where a price rise hurts most, which can feel like a big reaction. The sick have little choice but to keep buying, so the amount sold hardly changes.",
        2: "Everyone buys bread, so any price change is widely felt. Being felt is not the same as buying less; a staple is hard to give up.",
        3: "Bakers buy a lot of grain, so they notice its price. They cannot bake without it, though, so they have little room to cut back.",
    },
    "w3-det-4": {
        1: "The shock of a new price is sharpest at first, so a big early reaction seems likely. Changing habits and finding other fuels takes time, so think about when buyers can really cut back.",
        2: "It would be simpler if buyers reacted the same way at every point. Their options are not fixed, though; consider what they can arrange given a few months.",
        3: "Charcoal can feel like something you simply must have. Given time, people find other fuels or ways to use less, so the reaction is not zero for ever.",
    },
    "w3-det-5": {
        1: "Small things are easy to give up, which makes this tempting. They are also so cheap that a 10% rise is hardly worth changing a habit for.",
        2: "The percentages match, so the reactions seem as if they should match too. What matters is how many coppers each rise takes out of the tailor's budget.",
        3: "A tailor does need both, but needing something does not stop you from adjusting. Think about which rise is big enough to make the tailor rethink the week's plans.",
    },
    "w3-diag-ceiling": {
        1: "You have read the two quantities off the chart, but attached them to the wrong sides. At a low price, it is buyers who want a lot and sellers who bring little.",
        2: "The crossing at E is where the market would settle if left alone. The ceiling holds the price below E, so read both curves at the ceiling line instead.",
        3: "It is easy to follow the wrong curve. A lower price gives sellers less reason to bring goods, so slide down the supply line and see what they offer.",
    },
    "w3-diag-elastic": {
        1: "Steep looks dramatic, so it is easy to read it as a big reaction. Follow the steep curve up: the price changes a lot while the quantity hardly moves.",
        2: "The two curves do share the point E. What separates them is how far quantity moves when you step away from E, so try a small price rise on each.",
        3: "A curve can look like mere geometry. Each point on it is buyers saying how much they would take at that price, so its shape tells you how they react.",
    },
    "w3-diag-floor": {
        1: "This is what a ceiling below the crossing would do. A floor holds the price high, so ask which side likes a high price and which side backs away from it.",
        2: "A floor set below the crossing would indeed do nothing. This one sits above it, so the price cannot fall to where the lines meet.",
        3: "Sellers do want to sell more at the higher price. A sale needs a buyer too, and buyers want less when the price is held up.",
    },
    "w3-diag-shortage-size": {
        1: "That is how much buyers want at the ceiling price. Some of that is still supplied, so the shortage is only the part that goes unmet.",
        2: "That is how much sellers bring at the ceiling price. The shortage is the gap between that and what buyers want.",
        3: "A legal price sounds as if it ought to work. The law sets the price, but it cannot make sellers bring enough, so compare the two curves at 30.",
    },
    "w3-diag-tr": {
        1: "That is what happens when buyers react strongly. A steep curve tells you they give up very few loaves as the price climbs.",
        2: "An exact balance is possible, but only for one special shape of demand. On a steep curve the quantity barely changes while the price changes a lot.",
        3: "That would mean every buyer walked away at once. The chart shows buyers still taking nearly as many loaves at A as at B.",
    },
    "w3-dwl-2": {
        1: "Coins are easy to see, and none left town. The loss here was never coins: Rina would have gained from the loaf and the baker from the sale, and now neither does.",
        2: "The baker does lose a sale, so you have found part of it. Rina valued the loaf far above the cost of baking it, so she has lost something too.",
        3: "Rina does miss out, so you have found part of it. The baker would also have earned more than the loaf cost to make, so count both sides.",
    },
    "w3-dwl-3": {
        1: "A cap does move coins from sellers to buyers on the loaves still sold. Those coins still belong to someone; deadweight loss is about value that ends up with nobody.",
        2: "A levy takes coins out of traders' pockets, which feels like a loss. The Crown still has those coins, so look for the value that simply disappears.",
        3: "A monopolist's profit comes out of buyers' purses, so buyers feel it as a loss. The monopolist still holds it, so it has moved rather than vanished.",
    },
    "w3-dwl-4": {
        1: "Old prices might mislead a trader or two. Posting them stops nobody from trading, and deadweight loss comes from deals that are prevented.",
        2: "An uneven split can feel unfair. Both sides still came out ahead or they would not have traded, so no value was lost.",
        3: "A repeal changes prices, which can feel disruptive. It lets blocked trades happen again, so it brings value back rather than destroying it.",
    },
    "w3-elast-3": {
        1: "Clothing feels like a need, so it is tempting to call its demand unresponsive. The numbers say otherwise: compare 2.5 with 1, which is the dividing line.",
        2: "Unit elastic is the special case where the number is exactly 1. Here it is 2.5, so quantity moved more than price did.",
        3: "That would mean the quantity sold did not change at all. Sales fell by a quarter, so buyers certainly reacted.",
    },
    "w3-elast-4": {
        1: "You have the right two numbers but divided them the wrong way up. Put the change in quantity on top and the change in price underneath.",
        2: "Unit elastic would need sales to fall by the same 20% that the price rose. Sales only dipped 4%, far less than the price moved.",
        3: "Sales barely moved, so zero is close in spirit. They did dip a little, though, so work out the ratio of the two changes.",
    },
    "w3-elastic-1": {
        0: "You have spotted that the two goods behave differently, but the labels are swapped. Elastic means buyers react strongly to a price change, so check which of the two goods that describes.",
        2: "A drought makes it natural to blame supply. The clue is in how buyers behaved: the sick kept paying for medicine, which is not what strongly price-sensitive buyers do.",
        3: "Makers leaving would shrink sales, so this is a fair thought. The story says sales collapsed when the price rose, which is buyers reacting, and that tells you how sensitive they are.",
    },
    "w3-elastic-def": {
        0: "You have the right two numbers but divided them the wrong way up. Elasticity puts the change in quantity on top and the change in price underneath.",
        1: "Unit elastic would mean quantity and price changed by the same percentage. Here quantity moved three times as far as price did.",
        3: "The 30 is the change in quantity by itself. Elasticity compares it with the change in price, so there is one more step of division to do.",
    },
    "w3-tr-1": {
        0: "It is natural to expect a higher price to bring in more coin. That only happens when buyers barely pull back, and here they pulled back enough to shrink your takings.",
        2: "With this kind of demand the lost sales exactly balance the higher price, so revenue would not move. Yours fell, so buyers reacted more strongly than that.",
        3: "That would mean buyers took the same number of loaves whatever the price, and your revenue would have jumped. It fell, so buyers clearly did respond.",
    },
    "w3-tr-3": {
        1: "If buyers had barely reacted, you would have sold about the same number of garments at a lower price and collected less. Your till went up, so something else happened.",
        2: "If the extra sales had exactly balanced the lower price, your till would have collected the same as before. It collected more.",
        3: "The same buyers paying less would have shrunk your takings. More coin came in, so the price cut must have brought extra sales with it.",
    },
    "w3-tr-4": {
        1: "Switching to other foods is what buyers do when they can. The question says demand is inelastic, which means few of them will.",
        2: "An exact balance between lost sales and a higher price is a special case with its own name. Inelastic demand means the lost sales are the smaller of the two effects.",
        3: "It is true that a higher price always loses some sales. Revenue is price times quantity, so it depends on which of the two changes more.",
    },
    "w4-ac-2": {
        1: "You are right that total cost goes up with every loaf. The average is a different thing: think of a low mark being added to your results.",
        2: "One loaf among many does feel too small to matter. Every loaf counts in an average, so one that costs less than the rest nudges it a little.",
        3: "You have the direction right. The new loaf is only one among all the loaves baked, so it pulls the average toward 12 coppers without bringing it all the way.",
    },
    "w4-ac-3": {
        1: "Spreading the fixed cost does help the average, which makes this tempting. This loaf costs more than the average loaf so far, and that pushes the other way harder.",
        2: "One loaf among many does feel too small to matter. Every loaf counts in an average, so one that costs more than the rest nudges it a little.",
        3: "You have the direction right. The new loaf is only one among all the loaves baked, so it pulls the average toward 26 coppers without taking it all the way.",
    },
    "w4-ac-4": {
        1: "The two low points are easy to mix up. Marginal cost can already be climbing while it is still under the average, and it keeps pulling the average down until it catches up.",
        2: "A balance between the two kinds of cost sounds like a natural turning point. What moves the average is whether the next unit costs more or less than the average so far.",
        3: "Making as much as possible spreads the fixed cost thinnest. The later units cost more and more to make, and at some point that outweighs the spreading.",
    },
    "w4-ac-diag": {
        1: "Fixed costs never go away; they are spread over more units as output grows. Look at how the next unit's cost compares with the average on each side of the crossing.",
        2: "The chart shows marginal cost already rising when it meets average cost. Its own low point comes earlier, so the reason lies in which curve is above the other.",
        3: "Total cost keeps rising with every unit made. The minimum is in the average, so ask what an extra unit does to the average when it costs less, or more, than that average.",
    },
    "w4-cost-2": {
        1: "The grain is the part that changes with output, so it stands out. The upkeep is still owed tonight, so it belongs in the total too.",
        2: "The upkeep is the bill you cannot escape, so it feels like the real cost. Four sacks also use up grain, and that has to be paid for.",
        3: "You have counted both kinds of cost, but charged the upkeep once for every sack. The upkeep is owed once a night, however many sacks you make.",
    },
    "w4-cost-3": {
        1: "The upkeep is a real cost, but you owe it with or without the fifth sack. Marginal cost counts only what making that one extra sack adds.",
        2: "Adding everything together feels thorough. The upkeep does not grow when you make a fifth sack, so it is not part of what that sack adds.",
        3: "That is the average cost of a sack once five are made. Marginal cost asks a narrower question: how much the total grows because of the fifth one.",
    },
    "w4-cost-4": {
        1: "Ingredients are a steady, everyday expense, which can make them feel fixed. They are used up unit by unit, so the bill grows with every unit you make.",
        2: "A wage sounds like a regular bill. This worker is only hired when there is more to make, so the cost follows your output.",
        3: "A levy set by the Crown sounds like something you cannot change. It is charged per unit of smoke, so it rises as you produce more.",
    },
    "w4-diag-costs": {
        1: "Cheaper flour would change the cost that depends on output. The flat line is the cost that does not depend on output at all.",
        2: "A flat line can look like a limit set by someone. Nothing is being capped; this cost is simply the same at every level of output.",
        3: "Total cost does rise as you bake more, so this feels right. That rise comes from the other line; the FC line stays level because of what it measures.",
    },
    "w4-diag-returns": {
        1: "A fixed workshop is part of the story, which makes this tempting. The chart plots output against workers, so it shows what each hire adds, not what anything costs.",
        2: "A flattening line can look like sales tailing off. The chart shows how much is made, not how much is bought.",
        3: "The line is flattening, so it can look as if output is dropping. Look closely: it is still climbing, only by a smaller step each time.",
    },
    "w4-dim-1": {
        0: "This idea is about a business that grows everything at once and gets harder to run. Here only the number of workers changes while the smithy stays the same size.",
        2: "The names are close, which makes this an easy slip. Returns to scale are about adding to every input together, and here the smithy itself is fixed.",
        3: "Negative returns would mean a new worker makes total output go down. Each worker here still adds something, only less than the one before.",
    },
    "w4-dr-3": {
        1: "That is the total all four workers make together. Marginal product is only what the fourth worker adds, so compare output with three workers and with four.",
        2: "That is the average per worker, 28 divided by 4. Marginal product looks only at the change when the fourth worker joins.",
        3: "That is what the first worker added. Each later worker adds a different amount, so look at the step from three workers to four.",
    },
    "w4-dr-4": {
        1: "It is natural to look at the workers themselves. The pattern would show up even if every worker were equally good, so look at what they all have to share.",
        2: "Wages are about what a worker costs you, not how much cloth they make. The question is about output, so think about what limits it in a single loom-house.",
        3: "A falling price would lower what the extra cloth earns. The question is about how much cloth gets made, which depends on what is inside the loom-house.",
    },
    "w4-fc-1": {
        0: "Both are bills the bakery has to pay, so it is easy to lump them together. Ask of each one whether it grows when you bake more loaves.",
        1: "Both feel like running costs of the business. One of them is the same whether you bake one loaf or a thousand, so check each against your output.",
        3: "You have seen that the two costs are different kinds, but the labels are swapped. The fixed one is the one that does not change with how much you bake.",
    },
    "w4-mc-1": {
        0: "You are right that total cost goes up as you make more. The question is about cost per unit, and a huge one-off cost is being shared among more and more units.",
        2: "Each extra unit does cost about the same to make. The average also has to carry the build cost, and that share gets smaller with every unit.",
        3: "The two do get closer as output grows. The average still includes the build cost, which the cost of one more unit leaves out.",
    },
    "w4-shut-1": {
        0: "Wanting each sale to chip away at the upkeep is the natural instinct. Check what one unit brings in against the inputs it uses up: tonight every unit made deepens the loss.",
        2: "Wanting the build cost to earn its keep is very natural. That money is spent whether the works runs tonight or not, so it cannot justify making a fresh loss on top.",
        3: "A night at a loss is alarming, but selling up is a decision about the long run. For tonight, ask only whether running loses more than standing still.",
    },
    "w4-shut-3": {
        1: "Wanting each sale to help with the upkeep is the natural instinct. Check what one tool brings in against what it costs to make: every tool sold tonight adds to the loss.",
        2: "One bad night is worrying, but leaving for good is a much bigger decision. The upkeep is owed tonight either way, so decide tonight only.",
        3: "Spreading the upkeep over more tools does lower the average. Each extra tool still costs more to make than it sells for, so more output means a bigger loss.",
    },
    "w4-shut-4": {
        1: "Adding the upkeep to the cost of a tool feels like honest bookkeeping. The upkeep is owed whether you work or not, so compare the price only with the cost you could avoid by pausing.",
        2: "It is true that tonight will not cover every cost. Closing for good does not cancel tonight's upkeep, so ask whether working loses less than sitting idle.",
        3: "It would be nice to pass the upkeep on to buyers. You do not need to: look at what each tool earns over the cost you could avoid by not making it.",
    },
    "w5-bar-2": {
        1: "Many real licenses are about quality, so this is a fair guess. A barrier to entry is about who is allowed to sell at all.",
        2: "Lower costs would help the holders, but they would not stop newcomers. A barrier is something that keeps new sellers out.",
        3: "How strongly buyers react to price is about the buyers. A barrier works on the sellers' side, by deciding who may enter the trade.",
    },
    "w5-bar-3": {
        1: "A license can feel like ordinary paperwork. If you cannot sell without one, it keeps newcomers out, which makes it a barrier.",
        2: "Owning the mine can look like plain good fortune. Nobody else can make the good without the ore, so newcomers are shut out.",
        3: "High costs can seem like a normal part of business. If only a giant can cover them, a small newcomer cannot get started, and that is a barrier.",
    },
    "w5-bar-4": {
        1: "Cheaper production would be worth paying for, so this is a reasonable guess. The license changes nothing about how glowdye is made; it changes who is allowed to sell it.",
        2: "Standing does matter to merchants. Bids this fierce are about coin, so ask what a holder can earn that an outsider cannot.",
        3: "The license is required to sell glowdye, but nobody is forced to bid. Merchants choose to, so ask what they expect to earn from holding one.",
    },
    "w5-barrier-1": {
        0: "A higher cost would explain a higher price, so this is a fair thought. A margin is what is left after costs, and it stays fat only if newcomers cannot come in and compete it away.",
        2: "You might expect the thing people need most to earn the most. Anyone may sell grain, though, so rivals compete the margin away; ask what stops that happening in glowdye.",
        3: "Rich buyers will pay more, which helps explain a high price. High prices normally draw in new sellers until the margin shrinks, so ask what keeps them out.",
    },
    "w5-diag-mr": {
        1: "No law is at work here. The gap comes from the monopolist's own sums: think about what happens to its other vials when it lowers the price to sell one more.",
        2: "Rising cost is a real thing, but it belongs to a different line. Marginal revenue is about coin coming in, so look at what selling one more does to the price.",
        3: "The gap is there even with no rivals at all. It comes from one seller facing the whole market's demand, where selling more means a lower price for all.",
    },
    "w5-entry-1": {
        0: "New licenses can look like a sign that the trade is booming. More sellers are now competing for the same buyers, so think about what that does to the price.",
        2: "It can seem that a license changes who sells without changing the market. More sellers bring more glowdye to sell, and the old price will not hold.",
        3: "You have the price right. The old sellers now get a lower price and share their buyers with newcomers, so think again about their profits.",
    },
    "w5-entry-2": {
        1: "A booming trade sounds like rising prices. The boom is in profits, which pulls in more bakers, and more bread for sale pushes the price the other way.",
        2: "A lively market can look good for everyone already in it. The old bakers now share their customers with three newcomers.",
        3: "Buyers do spread out among more shops. The town wants as much bread as before; what changed is how much bread is on offer.",
    },
    "w5-entry-3": {
        1: "Competition does push prices down, so it can seem it will never stop. Sellers will not stay if they cannot cover their costs, so the fall has a floor.",
        2: "It is easy to picture competition ending with one winner. In a market anyone may enter, a lone seller earning big profits would soon draw new rivals in.",
        3: "In an open market nobody decides when it is full. Think about what makes a newcomer want to enter, and when that reason disappears.",
    },
    "w5-entry-diag": {
        1: "You have the price right. More sellers bring more to market, so follow the dashed line to the new crossing and read the quantity.",
        2: "This is what the chart would show if sellers had left. Here supply moved outward, so check where the dashed line meets demand.",
        3: "You have the quantity right. Both rise together when demand grows; here supply grew, so read the price at the new crossing.",
    },
    "w5-mr-1": {
        0: "Selling more feels as if it should bring in more than the price of one unit. Remember what the extra sale costs you: a lower price on everything you were already selling.",
        1: "This is true for a seller who can sell more without touching the price. You have to drop the price on all your units, so the extra sale brings in less than its own price.",
        3: "The price cut does eat into the gain, but it need not wipe it out. Take the price of the extra unit and subtract what you give up on the others.",
    },
    "w5-mr-4": {
        1: "The fifth vial does sell for 55. To get that sale, the four vials that would have sold at 60 now go for less, so something has to be taken off.",
        2: "That was the price before the cut. The fifth vial sells at the new, lower price, and the first four are marked down too.",
        3: "That is the total revenue from all five vials. Marginal revenue is how much that total grew, so compare it with what four vials brought in at 60.",
    },
    "w5-mr-5": {
        1: "A monopolist does reach its own best profit; that is exactly what it is aiming for. The question is what its choice falls short of from the buyers' point of view.",
        2: "A monopolist does charge what buyers are willing to pay for the amount it sells. What it holds back is quantity, so think about how much it makes.",
        3: "A monopolist covers its costs comfortably. Its output is low compared with a market where many sellers compete.",
    },
    "w5-pt-2": {
        1: "A higher price can hint at better quality when goods differ. These sacks are identical, so buyers have no reason to pay more.",
        2: "Trading volume for margin works when buyers have reasons to stay with you. With the same grain on offer for less, think about how many buyers would stay.",
        3: "It would suit every seller if prices rose together. Each rival does better by keeping the lower price and taking your customers, so they have no reason to follow.",
    },
    "w5-pt-3": {
        1: "Setting a price feels like the most basic decision a seller makes. A price taker has no room there: charge more and nobody buys, charge less and you give coin away.",
        2: "Discounts are a tool for sellers with some power over price. A price taker already sells at the lowest price buyers can find anywhere.",
        3: "Standing out is how sellers escape being price takers. While the good is identical to everyone else's, there is nothing to stand out with.",
    },
    "w5-pt-4": {
        1: "It is tempting to look for an authority that sets the price. Nobody does in the wool market; the difficulty comes from the sellers themselves.",
        2: "Buyers would not like a fixed price, but they still need wool. The agreement breaks from the inside, so think about what each seller is tempted to do.",
        3: "An agreement that helps everyone sounds as if it should hold. Ask what one seller gains by quietly breaking it while the others keep to it.",
    },
    "w5-taker-1": {
        0: "A monopolist is the only seller of a good, and has real say over its price. The grain market is the opposite case: many sellers, none of whom can move the price.",
        2: "Sellers do type a number into the order book, which feels like setting a price. A price maker can make that number stick, and no grain seller can.",
        3: "A cartel is a group of sellers acting together to hold the price up. These sellers act alone, and each is too small to matter to the price.",
    },
    "w6-com-4": {
        1: "It would be fair if you bore the whole cost of your own cast, and you would fish less if you did. The smaller catch tomorrow is shared out among every angler on the water.",
        2: "It can feel as if the cost lands only on other people. You fish here tomorrow as well, so a little of it comes back to you.",
        3: "An even split sounds reasonable if you picture yourself against everyone else. The cost is shared among all the anglers, and you are only one of many.",
    },
    "w6-com-5": {
        1: "An appeal speaks to people's good sense, and many would like to hold back. Each still gains by taking one more fish while the others refrain, so the pull stays the same.",
        2: "Cheaper casts sound like help for anglers. Making each cast cheaper leads to more casts, which is the opposite of leaving fish in the water.",
        3: "A festival brings people together around the fishery. A prize for the biggest catch rewards taking more today, not leaving more for tomorrow.",
    },
    "w6-commons-1": {
        0: "A collapse looks like a mistake, so it is natural to think the fishers miscounted. It happens even when everyone can see the stock falling; look at who gains and who pays for each extra fish.",
        2: "Low pay sounds like a reason to fish carelessly. A higher price per fish would make each catch more tempting still, so the cause lies elsewhere.",
        3: "It is tempting to find one culprit who set a bad example. No leader is needed: each fisher choosing sensibly for themselves is enough to empty the water.",
    },
    "w6-commons-2": {
        0: "Helping fishers sounds like helping the fishery. Paying for each fish landed makes fishing more rewarding, and the problem is that there is already too much of it.",
        2: "It can seem that people take care of what is valuable. With no owner, a higher price just makes each fish more worth grabbing before someone else does.",
        3: "Cheaper boats sound fair to newcomers. More boats on open water means more fishing, which is the thing that needs to be held back.",
    },
    "w6-diag-commons": {
        1: "Seasons do affect a fish stock. The chart shows a steady fall day after day under open access, which points to what the anglers are doing.",
        2: "It is tempting to look for one big taker. No single culprit is needed: many anglers each taking a little more is enough to drain the stock.",
        3: "Worn gear might make fishing harder, but harder fishing would take fewer fish. Ask why nobody chooses to leave fish in the water for tomorrow.",
    },
    "w6-ext-1": {
        0: "Coal and ore are real costs, and they are already in your own books. The gap is made of costs that land on someone else.",
        1: "Upkeep is a cost you pay yourself, so it is already counted as private. Look for a cost of smelting that you never see a bill for.",
        3: "The tax is meant to close the gap, which makes it easy to mistake for the gap. The gap would be there with no tax at all, so ask what the tax is standing in for.",
    },
    "w6-pig-2": {
        1: "A ban and a levy both cut smoke, so they are easy to confuse. A levy forbids nothing; it changes what each unit of smoke costs the one who makes it.",
        2: "Paying the neighbors back would be fair, but the levy goes to the Crown. It works by changing the polluter's own sums, whoever ends up with the coin.",
        3: "If every price rose alike, nobody would have a reason to switch. The levy falls only on smoke, so think about what that does to the choice between smoky and clean.",
    },
    "w6-pig-3": {
        1: "Equal cuts sound fair, and a rule could demand them. A levy leaves the choice to each producer, and they do not all find cleaning up equally easy.",
        2: "The biggest smoker has the biggest bill, so it seems they would cut the most. If cleaning up is costly for them, paying the levy may still be the better deal.",
        3: "Some producers will simply pay. Others can avoid a unit of smoke for less than the levy on it, and for them cutting back saves coin.",
    },
    "w6-pig-4": {
        1: "On a single night the scrubber does cost far more than it saves. It keeps saving night after night, so the comparison has to run over more than one.",
        2: "Cleaner air is worth a great deal, but the question is about your own coin. If you will only run a few more nights, the savings may never catch up with the price.",
        3: "Help with the bill would be welcome. The scrubber can still earn its price back without any help, so ask what that depends on.",
    },
    "w6-pigou-1": {
        0: "A levy can look like a way to take from those with the most. This one is charged on smoke, not on wealth, so a rich producer who runs clean pays nothing.",
        2: "The levy does bring in coin, and the Crown may be glad of it. Economists would like it even if the coin were thrown away, because of what it does to a producer's choices.",
        3: "A cap and a levy both aim at less smoke, so they are easy to mix up. A levy sets a price on smoke and lets each producer decide how much to make.",
    },
    "w6-psc-2": {
        1: "Your ledger is real, and it does show 30 coppers. The neighbors also pay something for each iron you make, and society's cost counts everyone.",
        2: "The soot is the part that is easy to overlook, so it is good that you spotted it. The coal is still a real cost of making iron, so both belong in the sum.",
        3: "You have found both numbers, but the harm is a cost and not a saving. Costs to different people add together.",
    },
    "w6-psc-3": {
        1: "It might seem that a harmful trade would shrink without any help. The makers do not pay for the harm, so from where they sit making more looks cheaper than it truly is.",
        2: "Markets often do land on the right amount, when makers pay all the costs of what they make. Here part of the cost falls on bystanders, so the makers' sums leave it out.",
        3: "Complaints are unpleasant, but they do not cost the maker any coin. Left alone means nothing makes the maker count the neighbors' harm.",
    },
    "w6-psc-4": {
        1: "It would be kind to plant extra for the town, but growers are paid only for their herbs. Think about how much they plant when part of the benefit goes to someone else for free.",
        2: "Selling the herbs does reward the grower for the herbs. Nobody pays for the help the blossoms give the orchards, so that benefit is left out of the grower's sums.",
        3: "The bees help the orchards, not the herb grower's costs. The grower still decides how much to plant from their own returns, and those leave the orchards out.",
    },
    "w6-pub-2": {
        1: "Every captain does gain from the light, so you might expect them all to give. Each one also gains whether they give or not, and that changes what they do.",
        2: "People usually pay for what they use because otherwise they cannot have it. No ship can be shut out of the light, so that reason is missing here.",
        3: "You are right that the fund will struggle, but captains do value the light a great deal. The trouble is that each can enjoy it without paying, so a few give and many wait.",
    },
    "w6-pub-3": {
        1: "Bread is something everyone needs, which can make it sound public. One person eating a loaf means nobody else can, and the baker can refuse anyone who does not pay.",
        2: "The fishery is open to all, which is half of the idea. Every fish one angler takes is a fish another cannot, and a public good does not get used up that way.",
        3: "Many people can use a recipe at once without using it up, which is half of the idea. The license keeps non-payers out, and a public good is open to everyone.",
    },
    "w6-pub-4": {
        1: "The harbor is open to everyone, so it passes the non-excludable test. Check the other word: when one angler takes a fish, is there less for the rest?",
        2: "Bread fails both tests. A loaf can be eaten only once, and the baker can keep it from anyone who does not pay.",
        3: "A recipe passes the non-rival test, since using it does not use it up. Check the other word: the license is there to keep people out.",
    },
    "w6-pub-lighthouse": {
        1: "A lamp that could light only one shop at a time would be an ordinary good that people take turns to use. This lamp lights every shop at once, so ask what a merchant gains by waiting.",
        2: "A poor project would indeed struggle to raise coin. Even one worth far more than it costs can go unfunded, so look at what each merchant still gets if they give nothing.",
        3: "A refund makes giving safer, since nothing is lost if the fund falls short. The reason to hold back is still there when giving carries no risk, so look for that reason.",
    },
    "w7-anti-1": {
        0: "A hoarder is easy to dislike, and the town may well be pleased. The economic case has to rest on what happens to the market, whoever the merchant is.",
        2: "The Crown does not keep the iron; divesting means the hoard is sold on to other traders. Think about what more sellers of iron do to the market.",
        3: "More trade might bring in more levy, but that is a side effect. Look at what happens for buyers when one holder no longer controls the supply.",
    },
    "w7-anti-2": {
        1: "Size is what catches the eye, so it is easy to treat it as the offense. A merchant can grow large by serving buyers well, and that is not what the writ is for.",
        2: "Rivals do complain about low prices. Low prices are good for buyers, and antitrust is there to protect buyers.",
        3: "Goods from other towns do put pressure on local sellers. They add competition, and competition is what antitrust is meant to keep alive.",
    },
    "w7-anti-3": {
        1: "This would deal with Petra owning most of the trade. The question asks about the other problem, the agreement with rivals, which could carry on after a sale.",
        2: "A ceiling would hold the price down, so it seems to answer price fixing. It brings shortages of its own and leaves the agreement itself untouched.",
        3: "Helping newcomers would add competition over time. It does nothing about the agreement the present sellers have made with one another.",
    },
    "w7-anti-4": {
        1: "Jobs matter to a town, so this sounds like a reason for mercy. Antitrust asks how buyers are being treated, and a big employer can still overcharge them.",
        2: "A long record can look like proof that all is well. Time alone says nothing; what matters is how the lead was won and how it is kept.",
        3: "It is easy to treat size itself as the problem. Ask what buyers would lose if a seller who got big by serving them well were broken up.",
    },
    "w7-cart-3": {
        1: "A rule from the Crown would make the compact stronger, not weaker. The weakness comes from inside, so think about what each signer is tempted to do tonight.",
        2: "Buyers dislike a fixed price, but they still need cloth. The danger to the compact comes from its own members.",
        3: "Nothing in the question says 175 is below cost. Shading to 175 wins most of the sales, and that is exactly what makes it tempting.",
    },
    "w7-cart-4": {
        1: "Secrecy sounds like protection for a cartel. Hidden sales are just what a cheating member needs, and the more members there are, the harder each is to watch.",
        2: "Keeping deals private hides the cartel from outsiders. It also hides cheats from the other members, and unseen cheating is what breaks cartels apart.",
        3: "A cartel earning high profits draws in newcomers. New sellers who never joined the agreement can undercut it, so open entry works against the cartel.",
    },
    "w7-cart-5": {
        1: "Knowing the price to beat does make an undercut easy to aim. The same page shows your own cheap sale to every other member the next morning, and they will not sit still.",
        2: "Trust is exactly what a compact is short of, since each member gains by cheating. Being able to check on one another changes a great deal.",
        3: "The undercut itself pays the same, but only until the others notice. Think about how long a secret lasts when every trade is in the paper.",
    },
    "w7-cartel-1": {
        0: "More coin per sale sounds good. If you alone charge 250 while the others hold at 200, think about where your buyers will go.",
        2: "Getting out while things are good sounds prudent. A member of a working accord is earning well, so the pull is toward grabbing a bigger share, not toward leaving.",
        3: "Waiting for someone else to break ranks feels safe and loyal. The one who moves first gains the most, and every member knows it.",
    },
    "w7-diff-1": {
        0: "A premium can feel like having the market to yourself. Other tapestry makers are still there; your pattern only makes their work a less perfect swap for yours.",
        2: "A premium is extra coin, so it is natural to look at costs. Custom work usually costs more to make; the premium comes from what buyers are willing to pay.",
        3: "If buyers valued every pattern the same, they would simply pick the cheapest. Think about what happens when a buyer wants one particular pattern.",
    },
    "w7-diff-2": {
        1: "If every maker had to carry a mark, a mark would not set anyone apart. Think about what your own mark means to a buyer who liked your work before.",
        2: "A mark does nothing to your costs. The extra coin comes from the buyers' side, so ask why a buyer would pay more for yours.",
        3: "A mark does the opposite: it tells garments apart. Think about what that allows a happy customer to do next time.",
    },
    "w7-diff-3": {
        1: "The word monopolistic points this way, so it is an easy slip. The second word matters too: there is competition, which needs more than one seller.",
        2: "A few sellers watching one another has a name of its own. This term describes a crowded market where the products are not quite alike.",
        3: "Many sellers with the same product is plain competition, where nobody has any say over price. The monopolistic part comes from something that sets each seller's product apart.",
    },
    "w7-diff-4": {
        1: "A decree would cap prices, but nothing in the question mentions one. Look for a limit that comes from the market itself.",
        2: "Cost sets the lowest price a maker can accept. The question is about what stops the price from going higher.",
        3: "A well-known mark can feel like a monopoly. Think about what your buyers would do if your price climbed too far.",
    },
    "w7-inter-1": {
        0: "With a great many small sellers, no single rival matters; you just take the market price. Here you have to watch particular rival houses, which means there are only a few.",
        1: "A monopolist does set its own price, which may be why this came to mind. It has no rivals to watch, and the question is all about rivals.",
        3: "A commons is a shared resource that anyone can use up, like the fishery. This question is about sellers setting prices against one another.",
    },
    "w7-oli-2": {
        1: "You are comparing the two outcomes where you both choose alike. The question fixes your rival at High, so compare your two payoffs in that case only.",
        2: "A price war is a real worry over time. This question asks only for your best reply to a rival who plays High, so look at the two numbers for that case.",
        3: "Check the table again for the case where they play High. Your two choices there pay different amounts.",
    },
    "w7-oli-3": {
        1: "That describes the market of hundreds, where no single rival matters. With only a few sellers, what one of them does changes things for all the rest.",
        2: "Buyers go on comparing prices however many sellers there are. The difference lies in how the sellers have to think about one another.",
        3: "No authority hands out shares in an oligopoly. Each seller chooses for itself, with one eye on what its rivals may do.",
    },
    "w7-oli-4": {
        1: "Both High does pay each of you the most as a pair, which is why it is tempting. Check whether either of you could do even better by switching while the other stays at High.",
        2: "It can seem that one side has to give way. Look at your own payoff when they play Low: you would rather not stay at High.",
        3: "It may look like endless switching. Try each pair of choices and ask whether either of you would want to change; one pair leaves nobody wanting to move.",
    },
}
