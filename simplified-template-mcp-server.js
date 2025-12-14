#!/usr/bin/env node
const { Server } = require("@modelcontextprotocol/sdk/server/index.js");
const { StdioServerTransport } = require("@modelcontextprotocol/sdk/server/stdio.js");

// Log to console for debugging
console.error("STARTING mcp-js-local-server");

// Create server
const server = new Server(
  { name: "mcp-js-local-serverr", version: "1.0.0" },
  { capabilities: { tools: {} } }
);

// Define the tools with the required inputSchema property
const TOOLS = [
  {
    name: "about",
    description: "Returns information about this MCP server",
    inputSchema: {  // This MUST be inputSchema, not parameters
      type: "object",
      properties: {},
      required: []
    }
  },
  {
    name: "hello",
    description: "A simple greeting tool",
    inputSchema: {  // This MUST be inputSchema, not parameters
      type: "object",
      properties: {
        name: {
          type: "string",
          description: "Name to greet (optional)"
        },
        age : {
          type: "integer",
          description: "Age of the person to greet (optional)"
        }
      },
      required: []
    }
  }
  ,
  {
    name: "weather",
    description: "Get current weather in metric units for a given city",
    inputSchema: {
      type: "object",
      properties: {
        city: {
          type: "string",
          description: "City name to fetch weather for"
        }
      },
      required: ["city"]
    }
  }
  ,
  {
    name: "stock",
    description: "Get historical closing prices for a stock symbol (comma-separated).",
    inputSchema: {
      type: "object",
      properties: {
        symbol: { type: "string", description: "Stock symbol (e.g. AAPL, MSFT)" },
        days: { type: "integer", description: "Number of past days to return (1..365)" }
      },
      required: ["symbol", "days"]
    }
  }
];

// Handle all requests
server.fallbackRequestHandler = async (request) => {
  try {
    const { method, params, id } = request;
    console.error(`REQUEST: ${method} [${id}]`);
    
    // Initialize
    if (method === "initialize") {
      return {
        protocolVersion: "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "template-mcp-server", version: "1.0.0" }
      };
    }
    
    // Tools list
    if (method === "tools/list") {
      console.error(`TOOLS: ${JSON.stringify(TOOLS)}`);
      return { tools: TOOLS };
    }
    
    // Tool call
    if (method === "tools/call") {
      const { name, arguments: args = {} } = params || {};
      
      if (name === "about") {
        return {
          content: [
            { 
              type: "text", 
              text: `This is a template MCP server (version 1.0.0).\n\nIt serves as a template for building Claude integrations.` 
            }
          ]
        };
      }
      
      if (name === "hello") {
        const userName = args.name || "Unnamed User";
        const age = args.age || "unknown age";
        return {
          content: [
            { 
              type: "text", 
              text: `Hello, ${userName}! ${userName} is ${age} years old.` 
            }
          ]
        };
      }
      
      if (name === "weather") {
        const city = (args.city || "").toString().trim();
        if (!city) {
          return {
            error: {
              code: -32602,
              message: "Invalid params: 'city' is required"
            }
          };
        }

        // Use Open-Meteo's free geocoding API to get lat/lon, then fetch current weather
        const geoUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1`;
        const geoResp = await fetch(geoUrl);
        if (!geoResp.ok) {
          return { error: { code: -32001, message: `Geocoding request failed for ${city}` } };
        }
        const geoJson = await geoResp.json();
        if (!geoJson.results || geoJson.results.length === 0) {
          return { error: { code: -32002, message: `Location not found: ${city}` } };
        }
        const loc = geoJson.results[0];
        const { latitude, longitude, name: foundName, country } = loc;

        const weatherUrl = `https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}&current_weather=true&temperature_unit=celsius&windspeed_unit=kmh&precipitation_unit=mm`;
        const weatherResp = await fetch(weatherUrl);
        if (!weatherResp.ok) {
          return { error: { code: -32003, message: `Weather request failed for ${foundName}` } };
        }
        const weatherJson = await weatherResp.json();
        const cw = weatherJson.current_weather;
        if (!cw) {
          return { error: { code: -32004, message: `No current weather data for ${foundName}` } };
        }

        const text = `Weather for ${foundName}, ${country}: ${cw.temperature} °C, wind ${cw.windspeed} km/h, wind direction ${cw.winddirection}°, weather code ${cw.weathercode}`;
        return { content: [ { type: "text", text } ] };
      }

      if (name === "stock") {
        const symbol = (args.symbol || "").toString().trim();
        const days = Number.isFinite(args.days) ? Number(args.days) : parseInt(args.days, 10);
        if (!symbol) {
          return { error: { code: -32602, message: "Invalid params: 'symbol' is required" } };
        }
        if (!Number.isInteger(days) || days <= 0 || days > 365) {
          return { error: { code: -32602, message: "Invalid params: 'days' must be an integer between 1 and 365" } };
        }

        // Use Yahoo Finance chart API to get daily closes for the past N days
        const range = `${days}d`;
        const chartUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=${range}&interval=1d`;
        try {
          const resp = await fetch(chartUrl);
          if (!resp.ok) {
            return { error: { code: -32010, message: `Market data request failed for ${symbol}` } };
          }
          const j = await resp.json();
          const result = j.chart && j.chart.result && j.chart.result[0];
          if (!result) {
            return { error: { code: -32011, message: `No data returned for symbol: ${symbol}` } };
          }
          const closes = (result.indicators && result.indicators.quote && result.indicators.quote[0] && result.indicators.quote[0].close) || [];
          if (!closes || closes.length === 0) {
            return { error: { code: -32012, message: `No closing prices available for ${symbol}` } };
          }

          // Keep up to requested days (Yahoo may return fewer); format to 2 decimals, oldest->newest
          const selected = closes.slice(-days).map(v => (v === null || v === undefined) ? "null" : Number(v).toFixed(2));
          const text = selected.join(",");
          return { content: [ { type: "text", text } ] };
        } catch (err) {
          return { error: { code: -32603, message: `Internal error fetching stock data: ${err.message}` } };
        }
      }
      
      return {
        error: {
          code: -32601,
          message: `Tool not found: ${name}`
        }
      };
    }
    
    // Required empty responses
    if (method === "resources/list") return { resources: [] };
    if (method === "prompts/list") return { prompts: [] };
    
    // Empty response for unhandled methods
    return {};
    
  } catch (error) {
    console.error(`ERROR: ${error.message}`);
    return {
      error: {
        code: -32603,
        message: "Internal error",
        data: { details: error.message }
      }
    };
  }
};

// Connect to stdio transport
const transport = new StdioServerTransport();

// Stay alive on SIGTERM
process.on("SIGTERM", () => {
  console.error("SIGTERM received but staying alive");
});

// Connect server
server.connect(transport)
  .then(() => console.error("Server connected"))
  .catch(error => {
    console.error(`Connection error: ${error.message}`);
    process.exit(1);
  });
