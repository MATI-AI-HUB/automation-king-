# Flutter Engine & Play Core Deferred Components (official Flutter R8 rules)
-keep class io.flutter.app.** { *; }
-keep class io.flutter.plugin.** { *; }
-keep class io.flutter.util.** { *; }
-keep class io.flutter.view.** { *; }
-keep class io.flutter.** { *; }
-keep class io.flutter.plugins.** { *; }
-keep class com.banglarvoice.** { *; }

-dontwarn io.flutter.embedding.**
-dontwarn com.google.android.play.core.**
-dontwarn javax.naming.**
-dontwarn org.slf4j.**
