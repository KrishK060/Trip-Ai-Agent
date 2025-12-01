import { openai } from '@ai-sdk/openai';
import { streamText } from 'ai';
import { fetchContextData } from '@/lib/api-tools';
import { prisma } from '@/lib/prisma';

export async function POST(req) {
  const { tripData, sessionId, userMessage, userLocation } = await req.json();

  // 1. Fetch Data
  const context = await fetchContextData(tripData.destination, tripData.budget);

  if (context.error) {
    return new Response(JSON.stringify({ text: "I couldn't identify that location." }));
  }

  const { name, entryCity, locationType } = context.destinationInfo;

  // 2. DYNAMIC PROMPT CONSTRUCTION
  let guidePrompt = "";

  if (locationType === 'COUNTRY') {
    guidePrompt = `
      The user wants to explore the **Country of ${name}**.
      - **Start the trip in ${entryCity}** (Arrival Hub).
      - After 1-2 days in ${entryCity}, **include other famous cities/regions** in ${name} (e.g., if Thailand: Phuket, Chiang Mai).
      - Explain the travel between these cities (flight/train).
    `;
  } else if (locationType === 'STATE') {
    guidePrompt = `
      The user wants to explore the **State of ${name}**.
      - **Start in ${entryCity}** (Main Hub).
      - Include day trips or travel to other key towns/attractions within the state.
    `;
  } else {
    // It's a specific CITY
    guidePrompt = `
      The user wants to visit **${name}** (City).
      - Focus the entire itinerary on exploring ${name} in depth.
    `;
  }

  const systemPrompt = `
    You are an expert travel agent.
    Plan a ${tripData.days}-day trip.
    
    SCOPE:
    ${guidePrompt}
    
    REAL-TIME DATA (Arrival/Start Point - ${entryCity}):
    - Flights: ${JSON.stringify(context.flights)}
    - Hotels: ${JSON.stringify(context.hotels)}
    - Local Attractions (Start): ${JSON.stringify(context.attractions)}

    FORMAT:
    - Markdown.
    - Day-by-day headers.
    - Be specific about logistics between cities if moving around.
  `;

  const result = await streamText({
    model: openai('gpt-4o'),
    system: systemPrompt,
    messages: [{ role: 'user', content: "Plan my trip." }],
  });

  const encoder = new TextEncoder();
  let fullResponseText = ''; // Collect full response for database

  const stream = new ReadableStream({
    async start(controller) {
      try {
        for await (const chunk of result.textStream) {
          fullResponseText += chunk; // Accumulate the full response
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ text: chunk })}\n\n`));
        }
        controller.close();

        // Save to database after streaming completes
        if (userMessage && fullResponseText) {
          try {
            await prisma.chatLog.create({
              data: {
                userText: userMessage,
                aiText: fullResponseText,
                sessionId: sessionId || null,
              },
            });
            console.log('[DB] Chat log saved successfully');
          } catch (dbError) {
            console.error('[DB] Error saving chat log:', dbError);
            // Don't throw - we don't want to break the response if DB save fails
          }
        }
      } catch (error) {
        console.error('[Stream] Error during streaming:', error);
        controller.error(error);
      }
    },
  });

  return new Response(stream, { headers: { "Content-Type": "text/event-stream" } });
}

export async function GET(req) {
  const { searchParams } = new URL(req.url);
  const sessionId = searchParams.get('sessionId');

  if (!sessionId) {
    return new Response(
      JSON.stringify({ error: 'SESSION_ID_REQUIRED' }),
      { status: 400, headers: { 'Content-Type': 'application/json' } },
    );
  }

  try {
    const chats = await prisma.chatLog.findMany({
      where: { sessionId },
      orderBy: { createdAt: 'asc' },
    });

    return new Response(
      JSON.stringify({ chats }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  } catch (error) {
    console.error('[DB] Error fetching chat history:', error);
    return new Response(
      JSON.stringify({ error: 'FAILED_TO_FETCH_HISTORY' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } },
    );
  }
}