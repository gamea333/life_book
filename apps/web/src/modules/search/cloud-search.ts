/** Whether the API makes search vectors with Google Gemini rather than on its own server. */
export const CLOUD_SEARCH = process.env.NEXT_PUBLIC_CLOUD_SEARCH === 'true';
