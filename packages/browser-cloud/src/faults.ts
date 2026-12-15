import { isExpectedNoiseError } from '@nessie/error-reporting'
import { captureNodeFault } from '@nessie/error-reporting/node'

import { isCloudBrowserError } from './errors.js'

export const captureBrowserCloudFault = (error: unknown, phase: string, faultCode: string): void => {
  const statusCode = isCloudBrowserError(error) ? error.status : undefined
  if (isExpectedNoiseError(error, { statusCode })) return
  captureNodeFault(new Error(faultCode), { component: 'browser-cloud', phase, faultCode, statusCode })
}
