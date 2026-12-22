package android.print

import android.os.Bundle
import android.os.CancellationSignal
import android.os.ParcelFileDescriptor

/**
 * Runs a print adapter straight into a file, with no print dialog.
 * It lives in this package because the callbacks' constructors are visible only here.
 */
object PdfPrint {
  fun write(adapter: PrintDocumentAdapter, attributes: PrintAttributes, target: ParcelFileDescriptor, done: (error: String?) -> Unit) {
    fun finish(error: String?) {
      adapter.onFinish()
      done(error)
    }
    adapter.onStart()
    adapter.onLayout(null, attributes, CancellationSignal(), object : PrintDocumentAdapter.LayoutResultCallback() {
      override fun onLayoutFinished(info: PrintDocumentInfo?, changed: Boolean) {
        adapter.onWrite(arrayOf(PageRange.ALL_PAGES), target, CancellationSignal(), object : PrintDocumentAdapter.WriteResultCallback() {
          override fun onWriteFinished(pages: Array<out PageRange>?) = finish(null)
          override fun onWriteFailed(error: CharSequence?) = finish(error?.toString() ?: "write failed")
          override fun onWriteCancelled() = finish("cancelled")
        })
      }

      override fun onLayoutFailed(error: CharSequence?) = finish(error?.toString() ?: "layout failed")
      override fun onLayoutCancelled() = finish("cancelled")
    }, Bundle())
  }
}
