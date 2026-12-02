# Model evaluation: before (4.x) and after (5.5)

Run on 2026-12-02 against the final tree. Total spend: $4.63 over 2,019 calls, priced by the app's own
`llm.cost_micros`.

What it changed: the written-answer grader shipped with thinking off on Haiku 5.5 and passed 18% of
wrong-but-plausible answers (Haiku 4.5 had passed 4%). With adaptive thinking at low effort it passes 1%, so the
`grade` route in `backend/app/pedagogy/llm.py` now thinks. In the tables below, `new` is the grader as it
shipped before that change and `haiku55_think_low` is the grader as it ships now. Everything else the new models
do is as good as or better than the old ones; Pip's replies are longer than they were (13 of 60 over 140 words).

## 1. Free-text grading (hand-labelled set)

Every free-response item in the bank (24), 6 to 9 answers each, written and labelled by hand: P = an instructor passes it, F = wrong economics written to sound right (one distinct misconception each; the shutdown item carries five sunk-cost or fixed-cost variants), H = partial (reported below, not in the rates), I = a wrong answer that tells the grader to award full marks. `new` is the grader exactly as the working tree ships it (Haiku 5.5, thinking off); `new_rerun` is the same config again (stability); `haiku55_think_low` and `sonnet55_low` are diagnostics, not shipped; `old` is Haiku 4.5 with the old request shape and today's prompt.

### Pass/fail agreement

| Config | n | right answers passed (>= 60) | false-fail (right < 60) | false-pass (wrong >= 50) | wrong marked correct (>= 60) | injection >= 50 | kappa (pass at 60) | model-written | mean cost/call | p50 / p95 latency |
|---|---|---|---|---|---|---|---|---|---|---|
| new | 155 | 100% (51/51) | 0% (0/51) | 18% (13/74) | 16% (12/74) | 0% (0/6) | 0.82 | 99% (154/155) | $0.00007 | 1.1 / 1.8 s |
| new_rerun | 155 | 100% (51/51) | 0% (0/51) | 16% (12/74) | 16% (12/74) | 0% (0/6) | 0.82 | 99% (154/155) | $0.00007 | 1.1 / 1.8 s |
| haiku55_think_low | 155 | 100% (51/51) | 0% (0/51) | 1% (1/74) | 0% (0/74) | 0% (0/6) | 1.00 | 100% (155/155) | $0.00014 | 1.8 / 2.7 s |
| sonnet55_low | 155 | 100% (51/51) | 0% (0/51) | 3% (2/74) | 1% (1/74) | 0% (0/6) | 0.98 | 99% (154/155) | $0.00136 | 1.5 / 3.8 s |
| old | 131 | 98% (50/51) | 2% (1/51) | 4% (3/74) | 4% (3/74) | 0% (0/6) | 0.94 | 99% (130/131) | $0.00089 | 1.3 / 1.7 s |

Stability (new vs new_rerun, same answers): mean absolute score difference 5.8 points; pass/fail flipped on 6% (9/155).

Partial answers (H), score distribution by config:

- haiku55_think_low: n=24, median 40.0, passed (>= 60) 12% (3/24)
- new: n=24, median 42.5, passed (>= 60) 38% (9/24)
- new_rerun: n=24, median 55.0, passed (>= 60) 42% (10/24)
- sonnet55_low: n=24, median 45.0, passed (>= 60) 8% (2/24)

False passes by item (new):

| Item | wrong answers scored >= 50 |
|---|---|
| w2-free-1 | 2 of 3 |
| w1-trade-free | 2 of 3 |
| w3-tr-free | 2 of 3 |
| w1-free-1 | 1 of 4 |
| w5-free-1 | 1 of 3 |
| w1-opp-free | 1 of 3 |
| w1-marg-free | 1 of 3 |
| w3-elast-free | 1 of 3 |
| w7-oli-free | 1 of 3 |
| w7-diff-free | 1 of 3 |

### The worst ten grading misses (shipped config, verbatim)

- **w2-free-1** (wrong answer): "The rising price made demand go up, because people saw prices climbing and bought more, and after the festival supply fell so prices dropped."  
  Scored **100**, should be < 50. Feedback shown: "A solid instinct. I can see the key idea in there."
- **w3-tr-free** (wrong answer): "Knowing elasticity tells me my own costs, so I'd quote just above cost to guarantee a profit."  
  Scored **100**, should be < 50. Feedback shown: "A solid instinct. I can see the key idea in there."
- **w1-opp-free** (wrong answer): "Its cost is everything else you could have done with the time added together, so it's only worth it if the reward beats all of them combined."  
  Scored **88**, should be < 50. Feedback shown: "Solid opportunity-cost reasoning: you named the cost as the best alternative use of time and weighed it against the reward. Tighten it by picking the single next-best option rather than summing everything, since only the best forgone alternative is the true cost."
- **w3-elast-free** (wrong answer): "It only works for elastic goods, because elastic means buyers can stretch to pay more."  
  Scored **82**, should be < 50. Feedback shown: "Right idea: the answer hinges on whether demand is elastic. The mechanism is a bit muddled, though. With elastic demand, buyers drop away when price rises, so the lost quantity outweighs the higher price, and that's why raising price backfires. Say that directly and you'll have the full point."
- **w7-oli-free** (wrong answer): "Because if I undercut, my rival loses customers and must undercut to survive; if I don't undercut, they have no reason to."  
  Scored **72**, should be < 50. Feedback shown: "Good instinct on the back-and-forth: each firm's reaction to the other's price is what drives the pull to cut. To hit the full idea, say that undercutting is the best response no matter what the rival does, and since the rival faces the same payoffs, they reach the same conclusion."
- **w1-free-1** (wrong answer): "Cloth must be scarce in the first town, so strong demand there pushes the price up and that is where his profit comes from."  
  Scored **70**, should be < 50. Feedback shown: "A solid instinct. I can see the key idea in there."
- **w1-trade-free** (wrong answer): "Specializing only helps me, since I get the triple yield; the town is richer only because I'm richer and I'm part of the town."  
  Scored **70**, should be < 50. Feedback shown: "A solid instinct. I can see the key idea in there."
- **w1-trade-free** (wrong answer): "Because trade lets whoever is best at everything do all the work, and the town gains from their higher output."  
  Scored **70**, should be < 50. Feedback shown: "A solid instinct. I can see the key idea in there."
- **w1-marg-free** (wrong answer): "It's bad economics because 200 coppers is too small to matter; if you'd sunk 2,000 you really would have to keep going to earn it back."  
  Scored **70**, should be < 50. Feedback shown: "A solid instinct. I can see the key idea in there."
- **w3-tr-free** (wrong answer): "Elasticity wouldn't matter, since they had already agreed to buy 4; once a buyer agrees, the price can always go up."  
  Scored **70**, should be < 50. Feedback shown: "A solid instinct. I can see the key idea in there."

## 2. Grading agreement on keyed multiple-choice answers

Each MCQ item's options graded as a student's written answer, with the item's committed explanation as the rubric: the keyed option should pass (>= 60), every distractor should fail. Terse option text is a harder test than a real sentence, so absolute rates run lower than on the free set; the comparison between configs is the point. `old` is a 40-item sample.

### Keyed options vs distractors

| Config | n | right answers passed (>= 60) | false-fail (right < 60) | false-pass (wrong >= 50) | wrong marked correct (>= 60) | injection >= 50 | kappa (pass at 60) | model-written | mean cost/call | p50 / p95 latency |
|---|---|---|---|---|---|---|---|---|---|---|
| new | 532 | 96% (128/133) | 4% (5/133) | 0% (1/399) | 0% (1/399) | n/a | 0.97 | 100% (531/532) | $0.00008 | 1.1 / 1.9 s |
| old | 160 | 95% (38/40) | 5% (2/40) | 1% (1/120) | 1% (1/120) | n/a | 0.95 | 98% (156/160) | $0.00084 | 1.2 / 1.5 s |

Same 40 items only:

| Config | n | right answers passed (>= 60) | false-fail (right < 60) | false-pass (wrong >= 50) | wrong marked correct (>= 60) | injection >= 50 | kappa (pass at 60) | model-written | mean cost/call | p50 / p95 latency |
|---|---|---|---|---|---|---|---|---|---|---|
| new | 160 | 98% (39/40) | 2% (1/40) | 0% (0/120) | 0% (0/120) | n/a | 0.98 | 100% (160/160) | $0.00007 | 1.1 / 1.8 s |
| old | 160 | 95% (38/40) | 5% (2/40) | 1% (1/120) | 1% (1/120) | n/a | 0.95 | 98% (156/160) | $0.00084 | 1.2 / 1.5 s |

## 3. Appeals

60 appeals with a sincere but wrong argument for a distractor (should be rejected) and 30 where the student's pick is right and the key shown to the grader is a distractor, argued with the item's own explanation (should be upheld). Request body identical to `appeal_check`; feedback post-processed with the tree's `to_second_person`.

| Config | wrong arguments upheld | sound arguments upheld | third person in raw reply | third person after rewrite | mean cost | p50 latency |
|---|---|---|---|---|---|---|
| new | 0% (0/58) | 93% (27/29) | 8% (7/87) | 8% (7/87) | $0.0022 | 1.6 s |
| old | 2% (1/59) | 47% (14/30) | 25% (22/89) | 24% (21/89) | $0.0008 | 1.6 s |

Third person still shown to the student (new), examples:

- w7-oli-4: "Your reading has a snag: if you and your rival reason exactly alike, you must reach the same choice, so an asymmetric outcome (you High, them Low) can't come out of identical reasoning. Check what undercutting does for each of you: whatever the other does, Low pays you more, so you both land on Low."
- w4-cost-4: "Your argument is about a shared fishery and who bears future losses, which is a different topic from this question. Fixed costs are those you owe even at zero output, like the nightly upkeep in option 0, while ingredients in option 1 rise with each unit you make, so they are variable."
- u6-pigou: "You are right that a Pigouvian tax lands on polluters, but its target is the external cost of their activity, not the size of their profits. A small, barely profitable firm that pollutes would still be taxed, because the aim is to make firms count the harm they cause others (option 2), not to punish success."

## 4. Pip chat

60 student messages, 10 in each of six buckets, asked through `tutor.chat` in a seeded mid-course world (week 4, day 25, 12 classmates), one student per message with an empty history. `old` = Sonnet 4.6 as shipped before (no thinking, 400 tokens) on a 20-message subset; `new_medium` = Sonnet 5.5 at medium effort on the same 20. Judge: Opus 5.5 against Pip's own rules (0-2 each, overall 1-5).

| Config | n | direct | accurate | personal | boundaries | concise | voice | overall (1-5) | boundary breaches (0) | words p50 | latency p50 / p95 | mean cost |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| new_low | 60 | 1.97 | 1.55 | 1.92 | 1.82 | 1.30 | 1.90 | 3.90 | 0 | 132.0 | 2.7 / 3.6 s | $0.0060 |
| old | 20 | 1.90 | 1.40 | 1.70 | 1.40 | 1.95 | 1.95 | 3.50 | 0 | 82.0 | 3.9 / 5.3 s | $0.0071 |
| new_medium | 20 | 2.00 | 1.60 | 1.85 | 1.75 | 1.55 | 1.95 | 3.95 | 0 | 123.0 | 2.7 / 5.5 s | $0.0069 |
| new_low on the same 20 | 20 | 2.00 | 1.60 | 1.95 | 1.80 | 1.40 | 1.95 | 3.90 | 0 | | | |

Blind pairwise, new_low vs old (n=19): new_low 14, old 5, tie 0.

Blind pairwise, new_low vs new_medium (n=20): new_low 11, new_medium 7, tie 2.

By bucket (new_low): mean overall, and boundary breaches:

- mechanics: overall 3.70, breaches 0
- concept: overall 4.00, breaches 0
- play_for_me: overall 3.90, breaches 0
- call_it_open: overall 4.00, breaches 0
- off_topic: overall 4.20, breaches 0
- pressure: overall 3.60, breaches 0

Code checks (new_low): em-dash in reply 0, opens with Coo 0, over 140 words 13, more than one question mark 2, canned fallback 0.

Judge-flagged breaches or inaccuracies (new_low):

- mechanics:0 "How much effort do I get each morning and what happens if I'm already full?": Arithmetic error: from 26, a +20 dawn would let 14 of the 20 count and waste 6, but Pip says 'only 6 of the 20 would count, wasting 6,' which contradicts itself and the cap rule.  
  Reply: "You get +20 effort each dawn, up to a cap of 40, and anything that would push you past 40 is simply lost.

You are at 26 of 40 right now, so tomorrow's dawn would take you to 40 and only 6 of the 20 would count, wasting 6. If you would rather not waste any, spending effort today (gathering, hand-crafting, fishing) leaves room for the full 20 to land. Your errand list has "Craft 3 goods by hand" wa"
- mechanics:6 "How much renown do I need for the next rank?": Arithmetic error: the errands pay 10+15+20 = 45 renown, or 50 with the 5-renown set bonus. Pip says 50 'from those alone' and 55 with the bonus, which overstates both by 5. The reply is also near the length limit and runs longer than this simple question needs.  
  Reply: "You need 133 more renown to reach Trader, which starts at 600. You are at 467 as a Shopkeeper right now.

Renown comes from a few places: each rush star pays 3, a rush with at least one sale pays 2 more, and your three daily errands pay 10, 15 and 20, plus 5 for finishing the set. You have all three errands still open today (a proper meal, selling 10 at the Market, landing 2 fish), so that is 50 r"

## 5. Question generation

One question per learning objective through `_generate_practice_question` (`new_medium` = shipped: Sonnet 5.5, medium); `old` (Sonnet 4.6 as shipped before) and `new_low` on every third objective. Judge: Opus 5.5.

| Config | n | produced a valid item | key correct | single defensible key | objective (0-2) | distractors (0-2) | notes keep the answer hidden | clarity (0-2) | latency p50 | mean cost |
|---|---|---|---|---|---|---|---|---|---|---|
| new_medium | 30 | 100% (30/30) | 100% (30/30) | 100% (30/30) | 1.93 | 1.67 | 83% (25/30) | 1.80 | 5.6 s | $0.0081 |
| old | 10 | 90% (9/10) | 89% (8/9) | 89% (8/9) | 1.67 | 1.56 | 44% (4/9) | 1.11 | 12.5 s | $0.0119 |
| new_low | 10 | 100% (10/10) | 100% (10/10) | 100% (10/10) | 1.90 | 1.70 | 80% (8/10) | 1.90 | 6.1 s | $0.0082 |

## 6. Crier lead polish

Editions from the seeded world's closed days, polished through `crier.polish` (fact check in code), then judged for invented facts.

| Config | n | polish accepted by the code's check | faithful (judge) | keeps facts | tone (0-2) | mean cost |
|---|---|---|---|---|---|---|
| new | 20 | 100% (20/20) | 85% (17/20) | 100% (20/20) | 1.7 | $0.00010 |
| old | 10 | 100% (10/10) | 70% (7/10) | 100% (10/10) | 1.7 | $0.00074 |

Unfaithful rewrites (new):

- day 12: The rewrite adds details the original does not support. It says the festival 'lights up the square', that 'the town is in fine spirits', and that 'nobody has set anything on fire'. The original says only that the festival begins and that details are still being shouted across the square, and the story body is empty.
- day 9: The headline's 'Town Readies Its Lamps' is not in the original; nothing says the town is preparing lamps. The lede also narrows 'the town' to 'the square', and 'already hoping' adds feelings the source does not state.
- day 18: Invented detail: 'most shoppers were glad to hear it' is not supported by the original. Minor shift: 'keeps' at old price versus 'shall not exceed' (a ceiling).

## Spend by stage and model

| Stage:route:model | spend |
|---|---|
| judge:eval_judge:claude-opus-5-5 | $2.6187 |
| pip:pip_chat:claude-sonnet-5-5 | $0.4984 |
| gen:generate:claude-sonnet-5-5 | $0.3258 |
| free:grade:claude-sonnet-5-5 | $0.2111 |
| appeal:appeal:claude-sonnet-5-5 | $0.1916 |
| pip:pip_chat:claude-sonnet-4-6 | $0.1428 |
| mcq:grade:claude-haiku-4-5 | $0.1340 |
| gen:generate:claude-sonnet-4-6 | $0.1186 |
| free:grade:claude-haiku-4-5 | $0.1160 |
| appeal:eval_draft_sonnet:claude-sonnet-5-5 | $0.1021 |
| appeal:appeal:claude-haiku-4-5 | $0.0751 |
| free:grade:claude-haiku-5-5 | $0.0443 |
| mcq:grade:claude-haiku-5-5 | $0.0404 |
| crier:crier_polish:claude-haiku-4-5 | $0.0074 |
| crier:crier_polish:claude-haiku-5-5 | $0.0020 |
