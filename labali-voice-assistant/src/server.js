import express from 'express';
import dotenv from 'dotenv';
import restaurantsRouter from './routes/restaurants.js';
import callsRouter from './routes/calls.js';

dotenv.config();

const app = express();
app.use(express.json({ limit: '2mb' }));

app.get('/health', (_req, res) => {
  res.json({ status: 'ok', environment: process.env.NODE_ENV || 'development' });
});

app.use('/api/restaurants', restaurantsRouter);
app.use('/api', callsRouter);

app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(err.status || 500).json({ error: err.message || 'Unexpected error' });
});

const port = process.env.PORT || 4000;
app.listen(port, () => {
  console.log(`Labali Voice Receptionist API listening on port ${port}`);
});
