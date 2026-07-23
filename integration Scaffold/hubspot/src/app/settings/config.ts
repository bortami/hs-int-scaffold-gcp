/**
 * Integration configuration constants.
 *
 * TODO: Update these values when setting up a new integration.
 *
 * IMPORTANT: The INTEGRATION_API_BASE_URL must also be added to
 * permittedUrls.fetch in src/app/app-hsmeta.json.
 */

/** Base URL of the integration backend (GCP Cloud Run function URL). No trailing slash. */
export const INTEGRATION_API_BASE_URL = 'https://api.yourintegration.example.com';

/** Human-readable name of the external system being integrated. */
export const EXTERNAL_SYSTEM_NAME = 'External System';
