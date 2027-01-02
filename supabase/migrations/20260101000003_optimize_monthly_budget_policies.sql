ALTER POLICY "Users can read their own monthly budget"
  ON public.monthly_budgets
  USING ((SELECT auth.uid()) = user_id);

ALTER POLICY "Users can create their own monthly budget"
  ON public.monthly_budgets
  WITH CHECK ((SELECT auth.uid()) = user_id);

ALTER POLICY "Users can update their own monthly budget"
  ON public.monthly_budgets
  USING ((SELECT auth.uid()) = user_id)
  WITH CHECK ((SELECT auth.uid()) = user_id);

ALTER POLICY "Users can delete their own monthly budget"
  ON public.monthly_budgets
  USING ((SELECT auth.uid()) = user_id);
