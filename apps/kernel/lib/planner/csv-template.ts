export const PLANNER_CSV_TEMPLATE = [
  'type,title,kind,day,date,start_time,end_time,valid_from,valid_to,location,notes,travel_before_minutes,travel_after_minutes',
  'commitment,Computer Science,lecture,Monday,,09:00,10:30,2026-09-01,2027-01-31,Room 204,Weekly semester lecture,15,15',
  'commitment,Wedding,other,,2026-12-19,18:00,22:00,,,Garden Hall,One-off evening event,0,0',
  'holiday,Semester break,,,2026-12-14,,,,,,',
  '',
].join('\n');
