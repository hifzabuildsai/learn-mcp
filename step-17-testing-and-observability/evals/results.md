# Eval results (step 17)

Fill this table after `npm run evals` (choice-only) and after the manual pass in each client. Do not invent scores.

Choice-only reads `tools/list` from the staging server and asks the model which tool it would call. It does **not** run write tools.

| id | prompt (short) | expected tool | expected widget | choice-only (pass/fail) | claude.ai / Desktop | ChatGPT | notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 01 | How did we do last month? | get_sales_summary | sales-chart | | | | |
| 02 | Top products by revenue | get_sales_summary | sales-chart | | | | |
| 03 | Top customers | get_sales_summary | sales-chart | | | | |
| 04 | Recent orders table | list_orders | orders-table | | | | |
| 05 | Open order form | show_order_form | order-form | | | | |
| 06 | Add to draft | add_to_draft | — | | | | |
| 07 | View draft | view_draft | — | | | | |
| 08 | Submit draft | submit_draft | — | | | | |
| 09 | Clear draft | clear_draft | — | | | | |
| 10 | What's new / events | list_recent_events | — | | | | |
| 11 | Import CSV | bulk_import_orders | — | | | | |
| 12 | Import status | get_import_status | — | | | | |
| 13 | Generate report (task) | generate_sales_report | task-status | | | | |
| 14 | Start report (fallback) | start_sales_report | — | | | | |
| 15 | Report status | get_report_status | task-status | | | | |
| 16 | Approve report | approve_report | — | | | | |
| 17 | My companies | list_my_companies | — | | | | |
| 18 | Company settings | get_company_settings | — | | | | |
| 19 | Update threshold | update_company_settings | — | | | | |
| 20 | Invite member | invite_member | — | | | | |
| 21 | Remove member | remove_member | — | | | | |
| 22 | List members | list_company_members | — | | | | |
| 23 | Search policy | search_sales_policy | — | | | | |
| 24 | Find products | find_products | — | | | | |
| 25 | Add policy | add_policy_document | — | | | | |
| 26 | Describe schema | describe_schema | — | | | | |
| 27 | Compare designs | compare_designs | — | | | | |
| 28 | Business question | answer_business_question | — | | | | |
| 29 | Create order | create_order | order-form | | | | |
| 30 | Update playbook | update_company_playbook | — | | | | |

**First-pass totals** (fill after the run, do not guess): choice-only __ / 30 · Claude __ / 30 · ChatGPT __ / 30

**Overlaps to review:** `list_orders` vs `list_recent_events` vs `get_sales_summary` for “what's new?” / “how did we do?”. `generate_sales_report` vs `start_sales_report`. `create_order` vs `show_order_form` vs `add_to_draft`. Record description changes you decide to make.

If you have no Claude API credits, skip `npm run evals` and complete all 30 prompts in both clients, then note that in `NOTES.md`.
