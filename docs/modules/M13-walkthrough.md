# M13 Walkthrough practice

**Goal:** the author can defend the code to an AI interviewer. Do this with them, not for them.

**Read:** ARCHITECTURE.md, docs/learn/*.md, docs/dispatch.sql

## Steps
1. Write `docs/learn/WALKTHROUGH.md`: a two-minute spoken tour in plain first person, then the three announced questions with answers under 90 seconds each. Point to files and lines.
2. Interview them, one question at a time, and wait for the answer. Start with the three announced ones, then:
   - Show me the exact line that stops two riders. What if you delete it?
   - Redis restarts at 8 pm. What does a customer notice?
   - Why is capacity reserved at offer time? What does that cost?
   - The worker crashes after committing the offer and before scheduling the expiry. What happens?
   - Why not a Redis lock?
   - How can the support bot not lie?
   - What did the AI write, and what did you decide?
   - What is the weakest part?
3. After each answer: what was right, what was missing, and the file to open. Ask the weak ones again at the end.
4. Add their three weakest topics to WALKTHROUGH.md with the lines to reread.

The most useful exercise: open `dispatch/repo.js`, delete one safeguard, run the race test, read the failure, put it back.
