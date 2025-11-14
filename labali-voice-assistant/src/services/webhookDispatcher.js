import axios from 'axios';

export async function dispatchCallCompletion({ webhookUrl, payload }) {
  if (!webhookUrl) {
    console.warn('No webhook URL configured, skipping dispatch');
    return { delivered: false };
  }

  try {
    await axios.post(webhookUrl, payload, {
      timeout: 4000,
      headers: { 'Content-Type': 'application/json' },
    });
    return { delivered: true };
  } catch (error) {
    console.error('Failed to deliver webhook', error.message);
    return { delivered: false, error: error.message };
  }
}
