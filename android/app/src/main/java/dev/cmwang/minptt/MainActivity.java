package dev.cmwang.minptt;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(PttNativePlugin.class);
        super.onCreate(savedInstanceState);
    }
}
