'use server';

import { generateObject } from 'ai';
import { openai } from '@ai-sdk/openai';
import { z } from 'zod';

// NODE 1: PARSER AGENT
// Extracts structured data from messy user text
export async function parseTripRequest(userInput) {
  const schema = z.object({
    destination: z.string().describe("The city or country to visit"),
    days: z.number().nullable().describe("Duration of trip in days"),
    budget: z.string().nullable().describe("Budget limit (e.g. $2000, Cheap, Luxury)"),
    travelers: z.number().default(1),
    interests: z.array(z.string()).default([]),
    missingInfo: z.array(z.string()).describe("Array of field names that are critical but missing (specifically: destination, days, budget)"),
  });

  const { object } = await generateObject({
    model: openai('gpt-4o'), // CHANGED: gpt-4-turbo -> gpt-4o
    schema: schema,
    prompt: `Analyze the following travel request. Extract key fields. If 'destination', 'days', or 'budget' are missing, add them to the missingInfo array. Request: "${userInput}"`,
  });

  return object;
}