const locationService = require("../../server/services/locationService");

module.exports = async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  try {
    const { lat, lng, acc } = req.query;
    if (!lat || !lng) {
      return res.status(400).json({ success: false, message: "lat and lng query parameters are required" });
    }
    const result = await locationService.reverseGeocode(lat, lng, acc);
    return res.status(200).json(result);
  } catch (err) {
    console.warn("[client/reverseGeocode] Serverless fallback:", err.message);
    const parsedLat = parseFloat(req.query?.lat);
    const parsedLng = parseFloat(req.query?.lng);
    const parsedAcc = req.query?.acc ? parseFloat(req.query.acc) : null;
    let countryFallback = null;
    if (parsedLat >= 8.0 && parsedLat <= 37.6 && parsedLng >= 68.7 && parsedLng <= 97.25) {
      countryFallback = locationService.getCountry("IN");
    }
    return res.status(200).json({
      success: false,
      fallback: true,
      latitude: parsedLat,
      longitude: parsedLng,
      accuracy: parsedAcc,
      country: countryFallback ? countryFallback.name : "",
      countryCode: countryFallback ? countryFallback.code : "",
      countryData: countryFallback || null,
      message: "Location detected. Please enter your address details below."
    });
  }
};

