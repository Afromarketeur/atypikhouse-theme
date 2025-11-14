import OpenAI from 'openai';
import { supabase } from './supabaseClient.js';
import promptTemplate from '../agent/prompt.js';

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

const INTENT_KEYWORDS = {
  reservation: ['réserver', 'reservation', 'table', 'venir', 'dîner'],
  groupe: ['groupe', 'anniversaire', 'événement', 'beaucoup'],
  privatisation: ['privatiser', 'privatisation', 'événement privé'],
  informations: ['information', 'renseignement'],
  allergenes: ['allergène', 'allergies', 'sans gluten'],
  rappel: ['rappeler', 'rappel'],
  horaires: ['horaire', 'ouvert', 'heure'],
  adresse: ['adresse', 'venir', 'où'],
  menu: ['menu', 'carte', 'plat']
};

export async function detectIntent(transcriptText) {
  const lower = transcriptText.toLowerCase();
  for (const [intent, keywords] of Object.entries(INTENT_KEYWORDS)) {
    if (keywords.some((kw) => lower.includes(kw))) {
      return intent;
    }
  }
  return 'informations';
}

export async function extractStructuredData({
  transcript,
  restaurant,
}) {
  const prompt = promptTemplate
    .replace('{{assistant_name}}', restaurant.assistant_name || 'Labali')
    .replace('{{restaurant_name}}', restaurant.name || 'le restaurant');

  const completion = await openai.responses.create({
    model: 'gpt-4.1-mini',
    input: [
      {
        role: 'system',
        content: `${prompt}\nTu dois répondre en JSON valide selon ce schéma : {"intent":string,"customer":{name,phone,email},"reservation":{date,time,party_size,budget,comments},"flags":{allergies,requires_transfer}}`,
      },
      { role: 'user', content: transcript.join('\n') },
    ],
    response_format: { type: 'json_schema' },
  });

  const resultText = completion.output?.[0]?.content?.[0]?.text || '{}';
  const parsed = safeJSONParse(resultText);

  return {
    intent: parsed.intent || (await detectIntent(transcript.join(' '))),
    structuredPayload: parsed,
    needsHumanTransfer: parsed?.flags?.requires_transfer || false,
  };
}

function safeJSONParse(text) {
  try {
    return JSON.parse(text);
  } catch (error) {
    console.warn('Failed to parse JSON response from LLM', error);
    return {};
  }
}

export async function computeCost({ minutes, restaurantId }) {
  const minutePrice = Number(process.env.VOICE_MINUTE_PRICE_CENTS || 20);
  const costCents = Math.round(minutes * minutePrice);

  if (!restaurantId) {
    return { minutes, costCents };
  }

  const monthKey = new Date().toISOString().slice(0, 7) + '-01';
  await supabase.rpc('increment_billing_counter', {
    p_restaurant_id: restaurantId,
    p_minutes: minutes,
    p_cost_cents: costCents,
  }).catch((error) => console.warn('Billing RPC failed', error.message));

  return { minutes, costCents };
}
