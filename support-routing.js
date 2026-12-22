const destination = '#devin-questions';
function config(saved) {
  return { enabled: saved?.enabled !== false, to: destination };
}
function claim(queue, channel, now, manualReady=false) {
  // During deployment an older runner still has DM-only instructions.
  if (channel !== destination) return null;
  const job = queue.find(a => a.type === 'tech_support' && a.status === 'pending' && (a.source!=='manual'||manualReady===true));
  if (!job) return null;
  Object.assign(job, { to: destination, status: 'running', startedAt: now });
  return { ...(job.source==='manual'?{manual:true}:{}), id: job.id, to: destination, items: job.items || [], test: job.test || null };
}
module.exports = { destination, config, claim };
