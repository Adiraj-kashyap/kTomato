// For work that follows a commit. The change is already saved, so a failure here must not turn the answer
// into an error. The sweeper repeats whatever got lost.
export async function afterCommit(work) {
  try {
    await work();
  } catch (err) {
    console.error('after commit:', err.code || err.message);
  }
}
