import {
  addTier,
  createEvent,
  listMyEvents,
  publishEvent,
} from '../api.js';
import { el, formatEventDate, formatPrice } from '../ui.js';

const statusMessage = document.querySelector('#status');
const eventForm = document.querySelector('#event-form');
const tierPanel = document.querySelector('#tier-panel');
const tierForm = document.querySelector('#tier-form');
const tierList = document.querySelector('#tier-list');
const publishButton = document.querySelector('#publish-event');
const myEvents = document.querySelector('#my-events');
let currentEvent;
let currentTiers = [];

function showStatus(message, kind = 'info') {
  statusMessage.textContent = message;
  statusMessage.className = `notice${kind === 'error' ? ' notice-error' : ''}`;
  statusMessage.hidden = message === '';
}

function values(form) {
  return Object.fromEntries(new FormData(form));
}

async function perform(button, message, action) {
  button.disabled = true;
  showStatus(message);
  try {
    await action();
  } catch (error) {
    showStatus(error.message || 'The request could not be completed.', 'error');
  } finally {
    button.disabled = false;
  }
}

function renderOwnedEvents(events) {
  myEvents.replaceChildren();
  if (events.length === 0) {
    myEvents.append(el('p', { className: 'empty-state' }, 'You have not created any events yet.'));
    return;
  }
  myEvents.replaceChildren(...events.map((event) => el('article', { className: 'booking-card' }, [
    el('div', {}, [
      el('p', { className: 'eyebrow' }, `${event.city} · ${formatEventDate(event.date)}`),
      el('h3', {}, event.title),
      el('p', {}, `${event.venue} · ${event.status}`),
      el('p', {}, `${event.tiers.length} ticket tier${event.tiers.length === 1 ? '' : 's'}`),
    ]),
    event.status === 'draft' && event.tiers.length > 0
      ? el('button', {
        className: 'button button-primary',
        type: 'button',
        onclick: async (clickEvent) => {
          await perform(clickEvent.currentTarget, 'Publishing event…', async () => {
            await publishEvent(event.id);
            await loadEvents();
            showStatus('Event published.');
          });
        },
      }, 'Publish')
      : null,
  ])));
}

async function loadEvents() {
  myEvents.replaceChildren(el('p', { className: 'empty-state' }, 'Loading your events…'));
  try {
    renderOwnedEvents(await listMyEvents());
  } catch (error) {
    showStatus(error.message || 'Your events could not be loaded.', 'error');
    myEvents.replaceChildren();
  }
}

eventForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const button = eventForm.querySelector('button[type="submit"]');
  perform(button, 'Creating event…', async () => {
    const input = values(eventForm);
    currentEvent = await createEvent({
      ...input,
      date: new Date(input.date).toISOString(),
    });
    currentTiers = [];
    tierList.replaceChildren();
    publishButton.disabled = true;
    tierPanel.hidden = false;
    eventForm.reset();
    await loadEvents();
    showStatus('Draft created. Add at least one tier before publishing.');
  });
});

tierForm.addEventListener('submit', (event) => {
  event.preventDefault();
  if (!currentEvent) {
    showStatus('Create a draft event before adding ticket tiers.', 'error');
    return;
  }
  const button = tierForm.querySelector('button[type="submit"]');
  perform(button, 'Adding ticket tier…', async () => {
    const input = values(tierForm);
    const tier = await addTier(currentEvent.id, {
      ...input,
      priceCents: Number(input.priceCents),
      capacity: Number(input.capacity),
    });
    currentTiers.push(tier);
    tierList.append(el('li', {}, `${tier.name} · ${formatPrice(tier.priceCents)} · ${tier.capacity} tickets`));
    publishButton.disabled = currentTiers.length === 0;
    tierForm.reset();
    await loadEvents();
    showStatus('Ticket tier added.');
  });
});

publishButton.addEventListener('click', () => {
  if (!currentEvent || currentTiers.length === 0) return;
  perform(publishButton, 'Publishing event…', async () => {
    await publishEvent(currentEvent.id);
    await loadEvents();
    showStatus('Event published and available to attendees.');
    tierPanel.hidden = true;
    currentEvent = undefined;
    currentTiers = [];
  });
});

loadEvents();
