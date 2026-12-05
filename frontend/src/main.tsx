import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { PublicOfferView } from './views/public/PublicOfferView';
import { PublicDocumentsView } from './views/public/PublicDocumentsView';
import { PublicUnsubscribeView } from './views/public/PublicUnsubscribeView';
import { PublicCandidateFormView } from './views/public/PublicCandidateFormView';
import { PublicTaskView } from './views/public/PublicTaskView';
import { PublicExitFormView } from './views/public/PublicExitFormView';
import './index.css';

const rootElement = document.getElementById('root');

if (!rootElement) {
  throw new Error('Failed to find root element');
}

// A candidate's form, offer, document and task links, a leaver's exit interview form, and the unsubscribe link in sequence emails, open on their own, outside sign-in: their token is the only key.
const linkToken = (path: string) => (window.location.pathname === path ? new URLSearchParams(window.location.search).get('token') : null);
const offerToken = linkToken('/offer');
const documentsToken = linkToken('/documents');
const unsubscribeToken = linkToken('/unsubscribe');
const candidateFormToken = linkToken('/candidate-form');
const taskToken = linkToken('/task');
const exitFormToken = linkToken('/exit-form');

// The signed-in app scrolls inside its own layout (body is overflow: hidden); these pages scroll the page itself.
if ([offerToken, documentsToken, unsubscribeToken, candidateFormToken, taskToken, exitFormToken].some((t) => t !== null)) document.body.classList.add('public-page');

ReactDOM.createRoot(rootElement).render(
  <React.StrictMode>
    {offerToken !== null ? <PublicOfferView token={offerToken} /> : documentsToken !== null ? <PublicDocumentsView token={documentsToken} /> : unsubscribeToken !== null ? <PublicUnsubscribeView token={unsubscribeToken} /> : candidateFormToken !== null ? <PublicCandidateFormView token={candidateFormToken} /> : taskToken !== null ? <PublicTaskView token={taskToken} /> : exitFormToken !== null ? <PublicExitFormView token={exitFormToken} /> : <App />}
  </React.StrictMode>,
);
