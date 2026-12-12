/**
 * Told to the model once when a run is taken over in place, after a deploy,
 * a crash or any other stop of the worker that was running it. The model, not
 * code, tells the person, in the person's own language; a run nobody is
 * waiting for resumes without it.
 */
export const RUN_RESUMED_INSTRUCTION =
  'Platform note, not from the person: your work on this request was interrupted because the '
  + 'worker running it stopped (for example, the server restarted for an update), and it has now '
  + 'resumed from your last saved step. Tool results you already received are kept. A call whose '
  + 'result was not recorded says its outcome is unknown and was not repeated; check before you '
  + 'call it again. In your next message to the person, say once, briefly and in their language, '
  + 'that you were interrupted and carried on from where you stopped. Do not mention it again.'
