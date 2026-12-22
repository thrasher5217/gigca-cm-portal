// The scanner reports failed reads separately from successfully read, empty channels.
// Keep prior alerts only within the same server and only for the affected channels.
function retainFailedChannels(previous, incoming) {
  const errors = String(incoming.scanStatus?.discord || '');
  const failed = new Map();
  for (const [,scope,id] of errors.matchAll(/\b(\w+): channel read failed (\d{15,22})\b/g)) {
    if (!failed.has(scope)) failed.set(scope,new Set());
    failed.get(scope).add(id);
  }
  function recover(scope,old,next,fields) {
    const ids = failed.get(scope);
    if (!ids || !old?.guildId || old.guildId !== next.guildId) return;
    for (const field of fields) {
      const saved = (old[field] || []).filter(row=>ids.has(row.channelId));
      next[field] = [...(next[field] || []).filter(row=>!ids.has(row.channelId)), ...saved];
    }
    if (next.discord?.channels) for (const id of ids) {
      const prior = old.discord?.channels?.[id];
      if (prior) next.discord.channels[id] = prior;
      else delete next.discord.channels[id];
    }
  }
  if (incoming.coaches) recover('coaches',previous.coaches,incoming.coaches,['items','activity','asks']);
  for (const c of incoming.campaigns || []) {
    recover(c.id,previous.campaigns.find(x=>x.id===c.id),c,['unanswered','tagged']);
  }
}
module.exports = {retainFailedChannels};
