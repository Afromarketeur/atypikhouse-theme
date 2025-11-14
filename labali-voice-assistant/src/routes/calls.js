import express from 'express';
import { supabase } from '../services/supabaseClient.js';
import { extractStructuredData, computeCost } from '../services/voiceAgent.js';
import { dispatchCallCompletion } from '../services/webhookDispatcher.js';

const router = express.Router();

router.post('/calls/events', async (req, res, next) => {
  try {
    const event = req.body;
    const {
      call_id: callId,
      restaurant_id: restaurantId,
      customer_phone: customerPhone,
      customer_name: customerName,
      transcript_chunk: transcriptChunk,
      metadata = {},
    } = event;

    if (!restaurantId) {
      return res.status(400).json({ error: 'restaurant_id is required' });
    }

    const { data: existingCall } = await supabase
      .from('call_sessions')
      .select('id, transcript')
      .eq('id', callId)
      .maybeSingle();

    const newTranscript = Array.isArray(existingCall?.transcript)
      ? [...existingCall.transcript]
      : [];

    if (transcriptChunk) {
      newTranscript.push(transcriptChunk);
    }

    const callPayload = {
      id: callId,
      restaurant_id: restaurantId,
      customer_phone: customerPhone,
      customer_name: customerName,
      transcript: newTranscript,
      status: 'in_progress',
      structured_payload: metadata?.structured_payload,
    };

    const { data, error } = await supabase
      .from('call_sessions')
      .upsert(callPayload, { onConflict: 'id' })
      .select('*')
      .single();

    if (error) throw error;

    res.status(200).json({ ok: true, call: data });
  } catch (error) {
    next(error);
  }
});

router.post('/calls/:id/complete', async (req, res, next) => {
  try {
    const callId = req.params.id;
    const { transcript = [], duration_seconds = 0 } = req.body;

    const { data: call, error: callError } = await supabase
      .from('call_sessions')
      .select('*, restaurants(*)')
      .eq('id', callId)
      .maybeSingle();

    if (callError) throw callError;
    if (!call) {
      return res.status(404).json({ error: 'Call not found' });
    }

    const transcriptText = transcript.map((t) => `${t.from}: ${t.text}`);
    const { intent, structuredPayload, needsHumanTransfer } = await extractStructuredData({
      transcript: transcriptText,
      restaurant: call.restaurants,
    });

    const minutes = Math.max(duration_seconds / 60, 0.1);
    const { costCents } = await computeCost({ minutes, restaurantId: call.restaurant_id });

    const updatePayload = {
      ended_at: new Date().toISOString(),
      transcript,
      structured_payload: structuredPayload,
      intent,
      status: 'completed',
      human_transfer: needsHumanTransfer,
      minutes,
      cost_cents: costCents,
    };

    const { data: updatedCall, error: updateError } = await supabase
      .from('call_sessions')
      .update(updatePayload)
      .eq('id', callId)
      .select('*')
      .single();

    if (updateError) throw updateError;

    const webhookPayload = {
      call_id: callId,
      restaurant_id: call.restaurant_id,
      assistant_name: call.restaurants?.assistant_name,
      intent,
      status: 'completed',
      minutes,
      cost_cents: costCents,
      structured_data: structuredPayload,
      transcript,
      human_transfer: needsHumanTransfer,
    };

    const webhookUrl = call.restaurants?.webhook_url || process.env.DEFAULT_WEBHOOK_URL;
    const webhookResult = await dispatchCallCompletion({ webhookUrl, payload: webhookPayload });

    await supabase
      .from('call_sessions')
      .update({ webhook_status: webhookResult.delivered ? 'delivered' : 'failed' })
      .eq('id', callId);

    res.json({ ok: true, call: updatedCall, webhook: webhookResult });
  } catch (error) {
    next(error);
  }
});

router.post('/webhooks/test', async (req, res, next) => {
  try {
    const webhookUrl = req.body.webhook_url || process.env.DEFAULT_WEBHOOK_URL;
    const { delivered, error } = await dispatchCallCompletion({
      webhookUrl,
      payload: req.body.payload || { message: 'test' },
    });

    res.json({ delivered, error });
  } catch (error) {
    next(error);
  }
});

export default router;
