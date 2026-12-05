import { NextResponse } from "next/server";

const weatherDescriptions: Record<number, string> = {
  0: "Clear sky",
  1: "Mainly clear",
  2: "Partly cloudy",
  3: "Overcast",
  45: "Foggy",
  48: "Rime fog",
  51: "Light drizzle",
  53: "Drizzle",
  55: "Heavy drizzle",
  61: "Light rain",
  63: "Rain",
  65: "Heavy rain",
  71: "Light snow",
  73: "Snow",
  75: "Heavy snow",
  80: "Light showers",
  81: "Showers",
  82: "Heavy showers",
  95: "Thunderstorm",
  96: "Thunderstorm with hail",
  99: "Thunderstorm with heavy hail"
};

function coordinate(value: string | null): number | null {
  if (!value) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const latitude = coordinate(url.searchParams.get("latitude"));
  const longitude = coordinate(url.searchParams.get("longitude"));
  if (latitude === null || longitude === null || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
    return NextResponse.json({ error: "Valid latitude and longitude are required." }, { status: 400 });
  }

  const weatherUrl = new URL("https://api.open-meteo.com/v1/forecast");
  weatherUrl.search = new URLSearchParams({
    latitude: String(latitude),
    longitude: String(longitude),
    current: "temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m",
    daily: "weather_code,temperature_2m_max,temperature_2m_min",
    temperature_unit: "fahrenheit",
    wind_speed_unit: "mph",
    timezone: "auto",
    forecast_days: "5"
  }).toString();

  try {
    const response = await fetch(weatherUrl, { next: { revalidate: 900 } });
    if (!response.ok) {
      return NextResponse.json({ error: "Weather service is unavailable." }, { status: 502 });
    }
    const data = await response.json();
    return NextResponse.json({
      timezone: data.timezone,
      current: {
        temperature: data.current.temperature_2m,
        feelsLike: data.current.apparent_temperature,
        humidity: data.current.relative_humidity_2m,
        windSpeed: data.current.wind_speed_10m,
        description: weatherDescriptions[data.current.weather_code] ?? "Unknown conditions"
      },
      forecast: data.daily.time.map((day: string, index: number) => ({
        date: day,
        high: data.daily.temperature_2m_max[index],
        low: data.daily.temperature_2m_min[index],
        description: weatherDescriptions[data.daily.weather_code[index]] ?? "Unknown conditions"
      }))
    });
  } catch (error) {
    console.error("Weather request failed", error);
    return NextResponse.json({ error: "Unable to load weather right now." }, { status: 502 });
  }
}
