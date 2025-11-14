import express from 'express';
import { supabase } from '../services/supabaseClient.js';

const router = express.Router();

router.post('/', async (req, res, next) => {
  try {
    const payload = req.body;
    const { data, error } = await supabase
      .from('restaurants')
      .upsert(payload, { onConflict: 'id' })
      .select('*')
      .single();

    if (error) throw error;
    res.status(201).json(data);
  } catch (error) {
    next(error);
  }
});

router.get('/:id', async (req, res, next) => {
  try {
    const { data, error } = await supabase
      .from('restaurants')
      .select('*')
      .eq('id', req.params.id)
      .single();

    if (error) throw error;
    res.json(data);
  } catch (error) {
    next(error);
  }
});

router.get('/:id/calls', async (req, res, next) => {
  try {
    const { intent, status, from, to } = req.query;
    let query = supabase
      .from('call_sessions')
      .select('*')
      .eq('restaurant_id', req.params.id)
      .order('started_at', { ascending: false });

    if (intent) query = query.eq('intent', intent);
    if (status) query = query.eq('status', status);
    if (from) query = query.gte('started_at', from);
    if (to) query = query.lte('started_at', to);

    const { data, error } = await query;
    if (error) throw error;

    res.json(data);
  } catch (error) {
    next(error);
  }
});

export default router;
