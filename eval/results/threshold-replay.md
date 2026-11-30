# Threshold replay

Re-scores the saved runs at sales thresholds 50 to 90, using the fit scores the model already produced. No new model calls, so this costs $0. The "Hot leads" column counts runs whose gold label is `sales_now`.

## claude-opus-5-5 (test, 3 runs per lead)

| Sales threshold | Correct routes | Hot leads reaching sales | Wrong leads sent to sales | Runs sent to sales |
|---|---|---|---|---|
| 50 | 108/108 | 30/30 | 0 | 30 |
| 60 | 108/108 | 30/30 | 0 | 30 |
| 70 (current) | 108/108 | 30/30 | 0 | 30 |
| 80 | 108/108 | 30/30 | 0 | 30 |
| 90 | 104/108 | 26/30 | 0 | 26 |

Fit scores of buying evaluations (lead:score, all runs): t01:102, t02:84, t02:97, t03:92, t04:105, t05:92, t06:107, t07:82, t09:102, t10:110, t13:39, t17:39

## claude-haiku-5-5 (test, 3 runs per lead)

| Sales threshold | Correct routes | Hot leads reaching sales | Wrong leads sent to sales | Runs sent to sales |
|---|---|---|---|---|
| 50 | 105/108 | 30/30 | 3 | 33 |
| 60 | 108/108 | 30/30 | 0 | 30 |
| 70 (current) | 108/108 | 30/30 | 0 | 30 |
| 80 | 108/108 | 30/30 | 0 | 30 |
| 90 | 108/108 | 30/30 | 0 | 30 |

Fit scores of buying evaluations (lead:score, all runs): t01:102, t02:105, t03:92, t04:105, t05:92, t05:97, t06:107, t07:97, t09:102, t10:110, t12:23, t15:40, t17:54

This is a sensitivity check on 36 synthetic leads, not a tuned threshold: with so few buying evaluations, a real threshold should come from real leads and the sales team's cost of a missed lead against a wasted alert.
