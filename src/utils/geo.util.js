// Great-circle distance in metres between two [lng, lat] points.
export const haversineMeters = ([lng1, lat1], [lng2, lat2]) => {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
};

// Linear interpolation between two [lng, lat] points (fraction 0..1).
export const lerpCoord = ([lng1, lat1], [lng2, lat2], f) => [
  lng1 + (lng2 - lng1) * f,
  lat1 + (lat2 - lat1) * f,
];
