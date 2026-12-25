// Turns for the fake CLI's scenario file, shaped like the real CLI's output: streamed deltas, then the envelope.
let n = 0;
const ev = (event) => ({ type: 'stream_event', event });
const end = (error) => ({ type: 'result', subtype: error ? 'error_during_execution' : 'success', stop_reason: 'end_turn', duration_ms: 5, total_cost_usd: 0, is_error: !!error });

function text(t) {
  const id = `msg_${++n}`;
  return [
    ev({ type: 'message_start', message: { id, role: 'assistant' } }),
    ev({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }),
    ev({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: t } }),
    { type: 'assistant', message: { id, role: 'assistant', content: [{ type: 'text', text: t }] } },
    ev({ type: 'content_block_stop', index: 0 }),
    ev({ type: 'message_stop' }),
  ];
}
function tool(name, input, { id = `tu_${++n}`, is_error = true } = {}) {
  const msg = `msg_${++n}`;
  return [
    ev({ type: 'message_start', message: { id: msg, role: 'assistant' } }),
    ev({ type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id, name, input: {} } }),
    ev({ type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: JSON.stringify(input) } }),
    { type: 'assistant', message: { id: msg, role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } },
    ev({ type: 'content_block_stop', index: 0 }),
    ev({ type: 'message_stop' }),
    { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'Delivered.', is_error }] } },
  ];
}
/** A turn played when a prompt contains `on`. Parts: text strings, {plan}, {ask: questions} and
 * {call: input}, the event of an update_surface call: the harness makes the call itself. */
export function turn(on, parts, { error = false, delay_ms } = {}) {
  const emit = parts.flatMap((p) => (typeof p === 'string' ? text(p) : p.plan !== undefined ? tool('ExitPlanMode', { plan: p.plan }) : p.call ? tool('mcp__code-conductor__code-surface__update_surface', p.call, { is_error: false }) : tool('AskUserQuestion', { questions: p.ask })));
  return { on: { type: 'prompt', text: on }, emit: [...emit, end(error)], ...(delay_ms ? { delay_ms } : {}) };
}
