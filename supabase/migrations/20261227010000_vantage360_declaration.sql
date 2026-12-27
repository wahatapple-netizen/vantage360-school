-- VANTAGE 360: assessor pre-issue declaration on the assessment.
-- {confirmed, knownRisk, note, at, by}. Until this is applied the app
-- keeps the declaration in the assessor's browser and says so.
alter table vantage360.assessments
  add column if not exists assessor_declaration jsonb;
