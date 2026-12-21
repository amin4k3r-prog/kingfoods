// ISO dates already use the São Paulo calendar. Work with whole days relative
// to Monday 1970-01-05 so time zones and daylight saving cannot shift a date.
const DAY = 86_400_000;
const mondayIndex = date => Date.parse(date + 'T00:00:00Z') / DAY - 4;
const iso = index => new Date((index + 4) * DAY).toISOString().slice(0, 10);
const weekday = index => ((index % 7) + 7) % 7;

export function isWeekend(date) {
  return weekday(mondayIndex(date)) >= 5;
}

// Counting from the Monday anchor makes cost independent of how old a title is.
// Observations freeze at Friday. Saturday and Sunday maturities roll to Monday.
function businessIndex(date, isDue) {
  const index = mondayIndex(date);
  return Math.floor(index / 7) * 5 + Math.min(weekday(index), isDue ? 5 : 4);
}

export function titleAge(due, asOf) {
  return businessIndex(asOf, false) - businessIndex(due, true);
}

export function effectiveDue(due) {
  const index = mondayIndex(due);
  const day = weekday(index);
  return day < 5 ? due : iso(index + 7 - day);
}

// Inverse for the "add" button of a D+ or D- column.
export function dueForAge(asOf, age) {
  const target = businessIndex(asOf, false) - age;
  const weeks = Math.floor(target / 5);
  return iso(weeks * 7 + (target - weeks * 5));
}

export function previousWeekday(date) {
  const prior = mondayIndex(date) - 1;
  return iso(prior - Math.max(0, weekday(prior) - 4));
}

// Indexed SQL condition: original due < cutoff. On Monday the cutoff is
// Saturday; on both weekend days it is Friday.
export function overdueBefore(asOf) {
  return iso(mondayIndex(dueForAge(asOf, 1)) + 1);
}
