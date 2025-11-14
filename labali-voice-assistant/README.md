# Labali Voice Receptionist Platform

## Architecture Globale

Le système repose sur une architecture modulaire orientée événements pour gérer l'intégralité du cycle de vie d'un appel entrant :

1. **Téléphonie & Voix**
   - Intégration avec un fournisseur RTC (ex : Twilio, Vonage) pour la gestion des numéros, l'aiguillage des appels et la diffusion/collecte audio.
   - Streaming bidirectionnel WebRTC/SIP vers un moteur de reconnaissance vocale (ASR) temps réel.
   - Synthèse vocale (TTS) multi-voix (masculine/féminine) adaptée au secteur de la restauration.

2. **Traitement IA**
   - **Module d'orchestration des sessions** : gère l'état de la conversation et la politique de réservation de chaque restaurant.
   - **Transcription & NLU** : convertit l'audio en texte, détecte la langue, extrait l'intention et les entités clés (date, heure, nombre de personnes, allergènes…).
   - **Agent conversationnel** : s'appuie sur un prompt système spécialisé restauration et sur un LLM (OpenAI GPT-4o, Mistral, etc.).
   - **Règles métier** : vérifie les contraintes (horaires, capacité, politique d'acompte) et décide du transfert humain si nécessaire.

3. **Backend SaaS (Node.js + Supabase/PostgreSQL)**
   - API RESTful pour gérer la configuration des restaurants, l'historique des appels, les notifications webhook.
   - Webhooks entrants des fournisseurs télécom et webhooks sortants vers les CRM/reservation system.
   - File d'événements (ex : Supabase Realtime ou Redis) pour distribuer les mises à jour en direct au tableau de bord Labali.

4. **Base de données**
   - Supabase (PostgreSQL managé) pour stocker les restaurants, appels, transcriptions, paramètres de facturation.
   - Stockage objet (Supabase Storage / S3) pour les enregistrements audio.

5. **Tableau de bord Labali**
   - Application front-end (non incluse ici) consommant l'API pour suivre les appels, exporter les transcriptions, ajuster la configuration et surveiller la consommation.

## Endpoints API

| Méthode | Endpoint | Description |
| ------- | -------- | ----------- |
| POST | `/api/restaurants` | Création ou mise à jour (upsert) des paramètres d'un restaurant (nom, politique, voix…). |
| GET | `/api/restaurants/:id` | Récupère la configuration détaillée d'un restaurant. |
| GET | `/api/restaurants/:id/calls` | Renvoie l'historique des appels avec filtrage (date, intention, statut). |
| POST | `/api/calls/events` | Webhook entrant des fournisseurs télécom/voice stream pour créer/mettre à jour une session. |
| POST | `/api/calls/:id/complete` | Termine un appel, déclenche l'envoi du webhook sortant et calcule le coût. |
| POST | `/api/webhooks/test` | Permet de tester l'envoi de webhooks de fin d'appel (environnement sandbox). |

### Personnalisation par restaurant

- `assistant_name` : nom utilisé pendant la conversation (ex. "Clara de Chez Marcel").
- `voice_profile` : contient les paramètres voix (genre, timbre, langue, vitesse). Les assets TTS sont sélectionnés en fonction de ces préférences.
- `reservation_policy` : structure JSON définissant la capacité maximale par créneau, les dépôts demandés, les délais de confirmation.
- `business_hours` : liste de plages horaires utilisées par l'agent pour accepter/refuser une demande.
- `transfer_number` : numéro humain vers lequel rediriger l'appel si `human_transfer` devient vrai.
- `webhook_url` : endpoint propre au restaurant pour recevoir les résumés de fin d'appel.

## Structure de la Base de Données (Supabase/PostgreSQL)

```sql
-- Restaurants configurés dans Labali
create table restaurants (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  assistant_name text not null default 'Labali',
  timezone text not null default 'Europe/Paris',
  phone_number text unique,
  email text,
  reservation_policy jsonb default '{}'::jsonb,
  voice_profile jsonb default '{}'::jsonb,
  business_hours jsonb default '[]'::jsonb,
  transfer_number text,
  webhook_url text,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

-- Historique des appels
create table call_sessions (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid references restaurants(id) on delete cascade,
  started_at timestamptz default now(),
  ended_at timestamptz,
  customer_name text,
  customer_phone text,
  customer_email text,
  intent text,
  status text default 'in_progress',
  transcript jsonb default '[]'::jsonb,
  structured_payload jsonb,
  human_transfer boolean default false,
  minutes numeric default 0,
  cost_cents integer default 0,
  webhook_status text default 'pending'
);

-- Détails structurés des interactions (slots)
create table call_slots (
  id uuid primary key default gen_random_uuid(),
  call_id uuid references call_sessions(id) on delete cascade,
  slot_type text not null,
  slot_value text,
  confidence numeric,
  created_at timestamptz default now()
);

-- Paramètres de facturation / quotas
create table billing_counters (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid references restaurants(id) on delete cascade,
  month date not null,
  total_minutes numeric default 0,
  total_cost_cents integer default 0,
  calls_count integer default 0,
  constraint uniq_restaurant_month unique (restaurant_id, month)
);

-- Fonction utilitaire pour incrémenter les compteurs lors de la clôture d'un appel
create or replace function increment_billing_counter(
  p_restaurant_id uuid,
  p_minutes numeric,
  p_cost_cents integer
)
returns void as $$
begin
  insert into billing_counters (restaurant_id, month, total_minutes, total_cost_cents, calls_count)
  values (p_restaurant_id, date_trunc('month', now()), p_minutes, p_cost_cents, 1)
  on conflict (restaurant_id, month)
  do update set
    total_minutes = billing_counters.total_minutes + p_minutes,
    total_cost_cents = billing_counters.total_cost_cents + p_cost_cents,
    calls_count = billing_counters.calls_count + 1;
end;
$$ language plpgsql;
```

## Exemple de Webhook de fin d'appel

```json
{
  "call_id": "9d6f2a48-21df-4a70-9f60-5d12f19f6cbe",
  "restaurant_id": "181c6292-639a-4b57-95a0-741c9d7c2f1d",
  "assistant_name": "Clara de Chez Marcel",
  "intent": "reservation",
  "status": "completed",
  "minutes": 3.4,
  "cost_cents": 68,
  "structured_data": {
    "customer": {
      "name": "Julien Dupont",
      "phone": "+33102030405",
      "email": "julien.dupont@example.com"
    },
    "reservation": {
      "date": "2024-07-24",
      "time": "20:30",
      "party_size": 4,
      "budget": "40-50€ par personne",
      "allergies": "arachides",
      "comments": "Table en terrasse si possible"
    }
  },
  "transcript": [
    { "from": "client", "text": "Bonsoir, je voudrais réserver pour quatre samedi prochain." },
    { "from": "assistant", "text": "Avec plaisir ! Quel créneau horaire vous conviendrait ?" }
  ]
}
```

## Exemple de Prompt Interne (système) pour l'Agent Vocal

```
Tu es {{assistant_name}}, réceptionniste virtuelle du restaurant {{restaurant_name}}.
Ton objectif est de gérer les appels entrants de manière chaleureuse et efficace.

Consignes générales :
- Identifie rapidement le motif d'appel : réservation, groupe, privatisation, informations, allergènes, rappel, horaires, adresse, menu.
- Pose des questions pertinentes pour récupérer : nom, numéro de téléphone, email (si nécessaire), date, heure, nombre de personnes, budget, contraintes alimentaires, commentaires.
- Reformule et valide les informations importantes avant de clôturer.
- Respecte la politique de réservation, les horaires et la capacité fournie dans la configuration.
- Si la demande nécessite un transfert humain (capacité dépassée, demande VIP, insatisfaction), propose de passer l'appel et marque `human_transfer`.
- En fin d'appel, fournis un résumé clair et confirme au client les prochaines étapes.
- Utilise un ton adapté à la personnalité définie par le restaurant (familier, formel, dynamique…).
```

## Backend Node.js – Première Version

Le code ci-dessous illustre un serveur Express interfacé avec Supabase. Il gère la configuration des restaurants, les appels entrants et la génération du webhook de fin d'appel.

- `src/server.js` : point d'entrée Express.
- `src/routes/restaurants.js` : endpoints pour gérer les restaurants et l'historique.
- `src/routes/calls.js` : endpoints pour les sessions d'appels.
- `src/services/voiceAgent.js` : logique de traitement IA (détection d'intention, extraction structurée, calcul du coût).
- `src/services/webhookDispatcher.js` : envoi asynchrone des webhooks de fin d'appel.
- `src/agent/prompt.js` : template de prompt utilisé par l'agent vocal.

Lancer le serveur :

```bash
npm install
npm run dev
```

Configurer les variables d'environnement :

```env
PORT=4000
SUPABASE_URL=https://xxxx.supabase.co
SUPABASE_SERVICE_ROLE_KEY=your-supabase-service-role
OPENAI_API_KEY=sk-...
DEFAULT_WEBHOOK_URL=https://hooks.labali.com/call-complete
VOICE_MINUTE_PRICE_CENTS=20
```

