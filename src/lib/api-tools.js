import Amadeus from "amadeus";
import { generateText } from "ai";
import { openai } from "@ai-sdk/openai";

// INIT AMADEUS
const amadeus = new Amadeus({
  clientId: process.env.AMADEUS_CLIENT_ID,
  clientSecret: process.env.AMADEUS_CLIENT_SECRET,
});

// ------------------------------------------------------
//  MAIN FUNCTION — FETCH CONTEXT DATA
// ------------------------------------------------------
export async function fetchContextData(locationQuery, budget, interests = []) {
  try {
    // STEP 1: Resolve destination safely
    const resolved = await resolveLocationSmart(locationQuery);
    if (!resolved) return { error: "LOCATION_NOT_FOUND" };

    const { requestedName, entryCity, locationType, airportIata, entryGeo } = resolved;

    console.log("Resolved:", resolved);

    // STEP 2: Auto-detect origin airport of user
    const userOrigin = await detectUserOriginAirport();
    console.log("User Origin:", userOrigin);

    // STEP 3: Fetch real travel data
    const [flights, hotels, attractions] = await Promise.all([
      fetchRealFlights(userOrigin, airportIata),
      fetchRealHotelsWithPrices(entryGeo),
      fetchRealPlaces(entryGeo),
    ]);

    // ALWAYS RETURN CLEAN JSON FORMAT
    return {
      destinationInfo: {
        name: requestedName,
        entryCity,
        locationType,
        iataCode: airportIata,
      },
      flights,
      hotels,
      attractions,
    };
  } catch (error) {
    console.error("API Error:", error);
    return { error: "API_ERROR" };
  }
}

// ------------------------------------------------------
//  AI LOCATION RESOLVER — FIXED JSON OUTPUT
// ------------------------------------------------------
async function resolveLocationSmart(query) {
  try {
    const { text } = await generateText({
      model: openai("gpt-4o-mini"),
      prompt: `
        Analyze destination: "${query}".
        ONLY RETURN CLEAN JSON EXACTLY LIKE:
        {
          "requestedName": "Dubai",
          "locationType": "CITY",
          "entryCity": "Dubai",
          "airportIata": "DXB",
          "entryGeo": { "lat": 25.2048, "lng": 55.2708 }
        }
      `,
    });

    const clean = text.replace(/```json|```/g, "").trim();
    return JSON.parse(clean);
  } catch (err) {
    console.error("Resolver Error:", err);
    return null;
  }
}

// ------------------------------------------------------
//  AUTO-DETECT ORIGIN AIRPORT
// ------------------------------------------------------
async function detectUserOriginAirport() {
  try {
    const res = await fetch("https://ipapi.co/json");
    const data = await res.json();

    const { latitude, longitude } = data;

    const airports = await amadeus.referenceData.locations.airports.get({
      latitude,
      longitude,
      radius: 100,
    });

    return airports.data?.[0]?.iataCode || "JFK";
  } catch (e) {
    return "JFK";
  }
}

// ------------------------------------------------------
//  HOTEL SEARCH + PRICES (SAFE VERSION)
// ------------------------------------------------------
async function fetchRealHotelsWithPrices(geo) {
  try {
    const hotelList = await amadeus.referenceData.locations.hotels.byGeocode.get({
      latitude: geo.lat,
      longitude: geo.lng,
      radius: 8,
    });

    if (!hotelList.data.length) return [];

    const top = hotelList.data.slice(0, 5);
    const ids = top.map((h) => h.hotelId).join(",");

    let pricing = [];
    try {
      const priceRes = await amadeus.shopping.hotelOffersSearch.get({
        hotelIds: ids,
        adults: 1,
        checkInDate: getNextMonthDate(),
        roomQuantity: 1,
        currency: "USD",
      });

      pricing = priceRes.data.map((offer) => ({
        name: offer.hotel.name,
        price: offer.offers?.[0]?.price?.total || "N/A",
        currency: offer.offers?.[0]?.price?.currency || "USD",
        description: offer.hotel.address?.cityName || "Hotel",
      }));
    } catch (e) {
      // fallback
      pricing = top.map((h) => ({
        name: h.name,
        price: "Check Availability",
        currency: "",
        description: "Hotel",
      }));
    }

    return pricing;
  } catch (e) {
    return [];
  }
}

// ------------------------------------------------------
//  FLIGHTS SEARCH (SAFE VERSION)
// ------------------------------------------------------
async function fetchRealFlights(origin, destination) {
  try {
    const res = await amadeus.shopping.flightOffersSearch.get({
      originLocationCode: origin,
      destinationLocationCode: destination,
      departureDate: getNextMonthDate(),
      adults: 1,
      max: 3,
    });

    return res.data.map((f) => ({
      airline: f.validatingAirlineCodes[0],
      price: f.price.total,
      currency: f.price.currency,
    }));
  } catch (e) {
    return [];
  }
}

// ------------------------------------------------------
//  ATTRACTIONS
// ------------------------------------------------------
async function fetchRealPlaces(geo) {
  try {
    const res = await amadeus.referenceData.locations.pointsOfInterest.get({
      latitude: geo.lat,
      longitude: geo.lng,
      radius: 8,
      categories: "SIGHTS,HISTORICAL",
    });

    return res.data.map((p) => ({
      name: p.name,
      category: p.category,
    }));
  } catch (e) {
    return [];
  }
}

function getNextMonthDate() {
  const d = new Date();
  d.setDate(d.getDate() + 30);
  return d.toISOString().split("T")[0];
}
