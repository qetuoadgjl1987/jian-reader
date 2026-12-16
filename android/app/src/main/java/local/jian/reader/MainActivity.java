package local.jian.reader;

import com.getcapacitor.BridgeActivity;
import android.os.Bundle;

public class MainActivity extends BridgeActivity {
    @Override public void onCreate(Bundle state) {
        registerPlugin(BookFilesPlugin.class);
        super.onCreate(state);
        // The reader handles document zoom. Keep the surrounding WebView at 1x.
        getBridge().getWebView().getSettings().setSupportZoom(false);
        android.webkit.WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG);
    }
}
