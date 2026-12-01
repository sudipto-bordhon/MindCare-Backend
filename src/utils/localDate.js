const DHAKA_TIME_ZONE = 'Asia/Dhaka';

export function getDhakaDateTime(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: DHAKA_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));

  return {
    date: `${values.year}-${values.month}-${values.day}`,
    hour: Number(values.hour)
  };
}

export function getDhakaCheckInDate(date = new Date()) {
  const { date: dhakaDate, hour } = getDhakaDateTime(date);
  if (hour >= 10) return dhakaDate;

  const previousDate = new Date(`${dhakaDate}T00:00:00.000Z`);
  previousDate.setUTCDate(previousDate.getUTCDate() - 1);
  return previousDate.toISOString().slice(0, 10);
}
