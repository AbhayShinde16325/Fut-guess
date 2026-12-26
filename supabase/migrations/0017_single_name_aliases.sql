-- Add individual normalized name tokens for convenient one-name answers.
-- Candidate selection still drops tokens shared by multiple players in the
-- selected category/provider pool.
update public.football_players as p
set accepted_answers = (
  select coalesce(jsonb_agg(alias order by alias), '[]'::jsonb)
  from (
    select distinct btrim(token) as alias
    from (
      select a.alias as token
      from jsonb_array_elements_text(coalesce(p.accepted_answers, '[]'::jsonb)) as a(alias)
      union all
      select t.token
      from regexp_split_to_table(p.normalized_name, '\s+') as t(token)
    ) source_names
    where btrim(token) <> ''
  ) unique_names
);
