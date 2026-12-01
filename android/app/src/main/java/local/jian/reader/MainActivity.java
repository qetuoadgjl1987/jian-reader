package local.jian.reader;

import com.getcapacitor.BridgeActivity;
import android.os.Bundle;

public class MainActivity extends BridgeActivity {
    @Override public void onCreate(Bundle state) {
        registerPlugin(BookFilesPlugin.class);
        super.onCreate(state);
        android.webkit.WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG);
    }
}
