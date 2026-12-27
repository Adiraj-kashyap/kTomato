export const LAT = { type: 'number', minimum: -90, maximum: 90 };
export const LNG = { type: 'number', minimum: -180, maximum: 180 };
export const UUID = { type: 'string', format: 'uuid', maxLength: 36 }; // the length refuses "urn:uuid:", which Postgres cannot read
