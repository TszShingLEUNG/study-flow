export async function callAI(client, body) {
  const { data, error } = await client.functions.invoke('revision-ai', { body });
  if (error) {
    if (error.context && typeof error.context.json === 'function') {
      let payload;
      try { payload = await error.context.json(); } catch { throw new Error(error.message); }
      throw new Error(payload.error || error.message);
    }
    throw error;
  }
  if (!data || data.error) throw new Error(data?.error || 'AI returned no response.');
  return data;
}
